const { app, BrowserWindow, ipcMain, shell, session, desktopCapturer, net, utilityProcess } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { pathToFileURL } = require('url');

// Keep ALL app data, cookies, cache, logs, temp, and local Whisper models strictly inside
// the app's own folder (e.g. D:\PrivateApp\Movie\CineFlow-Data) — NEVER write to C:\Users\...\AppData!
const appDataRoot = process.env.CINEFLOW_DATA_DIR
  ? path.resolve(process.env.CINEFLOW_DATA_DIR)
  : process.env.PORTABLE_EXECUTABLE_DIR
    ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'CineFlow-Data')
    : app.isPackaged
      ? path.join(path.dirname(process.execPath), 'CineFlow-Data')
      : path.join(__dirname, '..', 'CineFlow-Data');

const localUserDataDir = path.join(appDataRoot, 'userData');
const localSessionDataDir = path.join(appDataRoot, 'sessionData');
const localCacheDir = path.join(appDataRoot, 'cache');
const localTempDir = path.join(appDataRoot, 'temp');
const localLogsDir = path.join(appDataRoot, 'logs');

for (const dir of [localUserDataDir, localSessionDataDir, localCacheDir, localTempDir, localLogsDir]) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore if directory cannot be created
  }
}

process.env.TEMP = localTempDir;
process.env.TMP = localTempDir;
app.setPath('userData', localUserDataDir);
app.setPath('sessionData', localSessionDataDir);
app.setPath('cache', localCacheDir);
app.setPath('temp', localTempDir);
app.setAppLogsPath(localLogsDir);

// Never let stray background/network rejections crash the desktop app!
process.on('uncaughtException', () => {});
process.on('unhandledRejection', () => {});

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
const WEBVIEW_PARTITION = 'persist:cineflow_apps';
const COMPANION_PORT = 17890;

let mainWindow = null;
let popupBlockerEnabled = true;
const recentSubtitleUrls = new Map();

// Companion LAN live sync state (PC -> Mobile)
const companionClients = new Set();
let companionState = {
  movieTitle: 'CineFlow PC',
  siteName: '',
  currentLine: null,
  history: [],
  sites: [],
  updatedAt: Date.now(),
};

function getLocalIPv4Addresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const netInfo of nets[name] || []) {
      if (netInfo.family === 'IPv4' && !netInfo.internal) {
        ips.push(netInfo.address);
      }
    }
  }
  return ips;
}

function inferScriptSourceLang(text, fallback = 'auto') {
  if (fallback && fallback !== 'auto') return fallback;
  const s = String(text || '');
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(s)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh-CN';
  if (/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(s)) return 'vi';
  return 'auto';
}

function polishVietnameseSubtitle(raw) {
  return String(raw || '')
    .replace(/\u3000/g, ' ')
    .replace(/[。]/g, '.')
    .replace(/[，、]/g, ', ')
    .replace(/[！]/g, '!')
    .replace(/[？]/g, '?')
    .replace(/[「『]/g, '"')
    .replace(/[」』]/g, '"')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const UA_HEADER = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

// Dedicated background Whisper worker process (keeps UI & movie playback 100% 60fps smooth!)
let whisperWorker = null;
let whisperReqSeq = 0;
const whisperPending = new Map();

function ensureWhisperWorker() {
  if (whisperWorker) return whisperWorker;
  const workerPath = path.join(__dirname, 'whisper-worker.cjs');
  const child = utilityProcess.fork(workerPath, [], {
    env: {
      ...process.env,
      CINEFLOW_WHISPER_CACHE: path.join(localUserDataDir, 'whisper-models'),
      TEMP: localTempDir,
      TMP: localTempDir,
    },
  });

  child.on('message', (msg) => {
    if (!msg) return;
    if (msg.type === 'progress') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cineflow:local-whisper-progress', msg.payload);
      }
      return;
    }
    const pending = whisperPending.get(msg.id);
    if (!pending) return;
    whisperPending.delete(msg.id);
    if (msg.type === 'error') {
      pending.reject(new Error(msg.error || 'Whisper worker error'));
    } else {
      pending.resolve(msg.payload);
    }
  });

  child.on('exit', () => {
    whisperWorker = null;
    for (const [, p] of whisperPending.entries()) {
      p.reject(new Error('Whisper worker exited'));
    }
    whisperPending.clear();
  });

  whisperWorker = child;
  return child;
}

function callWhisperWorker(type, payload) {
  const child = ensureWhisperWorker();
  const id = ++whisperReqSeq;
  return new Promise((resolve, reject) => {
    whisperPending.set(id, { resolve, reject });
    child.postMessage({ id, type, payload });
  });
}

// Dedicated background Screen Subtitle OCR worker process (keeps video & 60fps UI completely smooth!)
let ocrWorker = null;
let ocrReqSeq = 0;
const ocrPending = new Map();

function ensureOcrWorker() {
  if (ocrWorker) return ocrWorker;
  const workerPath = path.join(__dirname, 'ocr-worker.cjs');
  const child = utilityProcess.fork(workerPath, [], {
    env: {
      ...process.env,
      CINEFLOW_OCR_CACHE: path.join(localUserDataDir, 'ocr-models'),
      TEMP: localTempDir,
      TMP: localTempDir,
    },
  });

  child.on('message', (msg) => {
    if (!msg) return;
    if (msg.type === 'progress') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cineflow:ocr-progress', msg.payload);
      }
      return;
    }
    const pending = ocrPending.get(msg.id);
    if (!pending) return;
    ocrPending.delete(msg.id);
    if (msg.type === 'error') {
      pending.reject(new Error(msg.error || 'OCR worker error'));
    } else {
      pending.resolve(msg.payload);
    }
  });

  child.on('exit', () => {
    ocrWorker = null;
    for (const [, p] of ocrPending.entries()) {
      p.reject(new Error('OCR worker exited'));
    }
    ocrPending.clear();
  });

  ocrWorker = child;
  return child;
}

function callOcrWorker(type, payload) {
  const child = ensureOcrWorker();
  const id = ++ocrReqSeq;
  return new Promise((resolve, reject) => {
    ocrPending.set(id, { resolve, reject });
    child.postMessage({ id, type, payload });
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function queryDictClient(base, text, sl, tl) {
  const params = new URLSearchParams({
    client: 'dict-chrome-ex',
    sl,
    tl,
    q: text,
  });
  const res = await fetchWithTimeout(`${base}?${params.toString()}`, { headers: UA_HEADER }, 2600);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  let translated = '';
  let detected = sl;
  if (Array.isArray(data)) {
    if (typeof data[0] === 'string') {
      translated = data[0];
    } else if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
      translated = data[0][0];
      if (typeof data[0][1] === 'string') detected = data[0][1];
    }
  }
  if (!translated || !translated.trim()) throw new Error('Empty dict result');
  return { translatedText: translated.trim(), detectedLang: detected };
}

async function queryGtxClient(text, sl, tl) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl,
    tl,
    dt: 't',
    q: text,
  });
  const res = await fetchWithTimeout(
    `https://translate.googleapis.com/translate_a/single?${params.toString()}`,
    { headers: UA_HEADER },
    2600
  );
  if (!res.ok) throw new Error(`GTX HTTP ${res.status}`);
  const data = await res.json();
  const translatedText = Array.isArray(data?.[0])
    ? data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('')
    : '';
  const detectedLang = typeof data?.[2] === 'string' ? data[2] : sl;
  if (!translatedText.trim()) throw new Error('Empty GTX result');
  return { translatedText: translatedText.trim(), detectedLang };
}

async function translateViaGoogleClients(text, sl, tl) {
  // Race the 2 fastest Google Neural MT endpoints in parallel — lowest possible latency (~90-180ms)!
  try {
    return await Promise.any([
      queryDictClient('https://clients5.google.com/translate_a/t', text, sl, tl),
      queryDictClient('https://translate.googleapis.com/translate_a/t', text, sl, tl),
    ]);
  } catch {
    // Fall through to GTX
  }

  try {
    return await queryGtxClient(text, sl, tl);
  } catch {
    // Fall through to MyMemory with explicit language
  }

  const myMemSource = sl === 'auto' ? 'en' : sl;
  const mmRes = await fetchWithTimeout(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(
      `${myMemSource}|${tl}`
    )}`,
    { headers: UA_HEADER },
    3500
  );
  if (!mmRes.ok) {
    throw new Error(`Translate upstream failed (${mmRes.status})`);
  }
  const mmData = await mmRes.json();
  const translated = String(mmData?.responseData?.translatedText || '').trim();
  if (!translated) throw new Error('Empty translation response');
  return { translatedText: translated, detectedLang: myMemSource };
}

async function googleGtxTranslate(text, sourceLang = 'auto', targetLang = 'vi', prevContextLine = '') {
  const cleaned = String(text || '').trim();
  if (!cleaned) return { translatedText: '', detectedLang: sourceLang };

  const sl = inferScriptSourceLang(cleaned, sourceLang);
  const tl = targetLang || 'vi';

  // Skip translation if dialogue is already in the target language
  if (sl !== 'auto' && sl.split('-')[0].toLowerCase() === tl.split('-')[0].toLowerCase()) {
    return { translatedText: cleaned, detectedLang: sl };
  }

  // Context-aware NMT: for short movie sentences (especially Japanese/Chinese/Korean where pronouns/subjects
  // are often omitted), include 1 preceding dialogue line on a separate line so Neural MT preserves context!
  const prevClean = String(prevContextLine || '').trim();
  const canUseContext =
    prevClean.length >= 2 &&
    prevClean.length <= 160 &&
    cleaned.length <= 140 &&
    !cleaned.includes('\n') &&
    !prevClean.includes('\n');

  if (canUseContext) {
    try {
      const combined = `${prevClean}\n${cleaned}`;
      const res = await translateViaGoogleClients(combined, sl, tl);
      const parts = res.translatedText
        .split(/\r?\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2) {
        return {
          translatedText: polishVietnameseSubtitle(parts[parts.length - 1]),
          detectedLang: res.detectedLang || sl,
        };
      }
    } catch {
      // fall through to single-line translate
    }
  }

  const single = await translateViaGoogleClients(cleaned, sl, tl);
  return {
    translatedText: polishVietnameseSubtitle(single.translatedText),
    detectedLang: single.detectedLang || sl,
  };
}

function broadcastCompanionEvent(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of companionClients) {
    try {
      res.write(frame);
    } catch {
      companionClients.delete(res);
    }
  }
}

function buildCompanionHtml() {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>CineFlow Mobile — Phụ Đề Trực Tiếp Từ PC</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #07090f; color: #f1f5f9; min-height: 100vh; display: flex; flex-direction: column;
    }
    header {
      padding: 14px 16px; background: #0e1320; border-bottom: 1px solid rgba(255,255,255,0.08);
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      position: sticky; top: 0; z-index: 10;
    }
    .brand { font-weight: 800; font-size: 15px; display: flex; align-items: center; gap: 8px; }
    .brand span { color: #fbbf24; }
    .badge {
      font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px;
      background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.35);
    }
    .spotlight {
      margin: 14px 14px 8px; padding: 18px; border-radius: 20px;
      background: linear-gradient(135deg, rgba(245,158,11,0.14), rgba(15,23,42,0.95), rgba(139,92,246,0.16));
      border: 1px solid rgba(245,158,11,0.38); min-height: 120px;
      display: flex; flex-direction: column; justify-content: center; gap: 8px;
    }
    .movie-title { font-size: 11px; color: #94a3b8; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .orig { font-size: 14px; color: #cbd5e1; line-height: 1.45; }
    .trans { font-size: 20px; font-weight: 800; color: #fcd34d; line-height: 1.38; }
    .note { font-size: 12px; color: #c4b5fd; background: rgba(139,92,246,0.15); padding: 6px 10px; border-radius: 10px; }
    .history { flex: 1; padding: 8px 14px 28px; display: flex; flex-direction: column; gap: 8px; }
    .item {
      padding: 12px 14px; border-radius: 14px; background: #0e1320;
      border: 1px solid rgba(255,255,255,0.07);
    }
    .item-meta { font-size: 11px; color: #94a3b8; margin-bottom: 4px; display: flex; justify-content: space-between; }
    .item-orig { font-size: 13px; color: #94a3b8; margin-bottom: 3px; }
    .item-trans { font-size: 15px; font-weight: 700; color: #fde68a; }
    .empty { text-align: center; color: #64748b; font-size: 13px; padding: 24px 12px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">🎬 Cine<span>Flow</span> Mobile</div>
    <div class="badge" id="status">Đang kết nối PC...</div>
  </header>
  <section class="spotlight">
    <div class="movie-title" id="movieTitle">Đang chờ phim từ PC...</div>
    <div class="orig" id="curOrig">Mở phim trên CineFlow PC, lời thoại và bản dịch chuẩn sẽ tự hiện ngay tại đây.</div>
    <div class="trans" id="curTrans"></div>
    <div class="note" id="curNote" style="display:none"></div>
  </section>
  <section class="history" id="history"></section>
  <script>
    const statusEl = document.getElementById('status');
    const titleEl = document.getElementById('movieTitle');
    const origEl = document.getElementById('curOrig');
    const transEl = document.getElementById('curTrans');
    const noteEl = document.getElementById('curNote');
    const historyEl = document.getElementById('history');

    function esc(s) {
      return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }
    function render(state) {
      if (!state) return;
      titleEl.textContent = (state.siteName ? state.siteName + ' • ' : '') + (state.movieTitle || 'CineFlow PC');
      const cur = state.currentLine || (state.history && state.history[0]) || null;
      if (cur) {
        origEl.textContent = (cur.speaker ? '[' + cur.speaker + '] ' : '') + (cur.originalText || '');
        transEl.textContent = cur.translatedText || 'Đang dịch...';
        if (cur.note) {
          noteEl.style.display = 'block';
          noteEl.textContent = '💡 ' + cur.note;
        } else {
          noteEl.style.display = 'none';
        }
      }
      const list = Array.isArray(state.history) ? state.history : [];
      if (list.length === 0) {
        historyEl.innerHTML = '<div class="empty">Chưa có lời thoại nào được ghi nhận.</div>';
        return;
      }
      historyEl.innerHTML = list.slice(0, 40).map(item => (
        '<div class="item">' +
          '<div class="item-meta"><span>' + esc(item.speaker || 'Lời thoại') + '</span><span>' + esc(item.timeLabel || '') + '</span></div>' +
          '<div class="item-orig">' + esc(item.originalText) + '</div>' +
          '<div class="item-trans">' + esc(item.translatedText || 'Đang dịch...') + '</div>' +
        '</div>'
      )).join('');
    }

    fetch('/api/state').then(r => r.json()).then(render).catch(() => {});
    const es = new EventSource('/api/events');
    es.onopen = () => { statusEl.textContent = '● Đã đồng bộ PC'; };
    es.onerror = () => { statusEl.textContent = 'Đang kết nối lại...'; };
    es.addEventListener('state', (ev) => {
      try { render(JSON.parse(ev.data)); } catch {}
    });
  </script>
</body>
</html>`;
}

function startCompanionServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = (req.url || '/').split('?')[0];

    if (reqUrl === '/' || reqUrl === '/companion') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildCompanionHtml());
      return;
    }

    if (reqUrl === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(companionState));
      return;
    }

    if (reqUrl === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(companionState)}\n\n`);
      companionClients.add(res);
      req.on('close', () => {
        companionClients.delete(res);
      });
      return;
    }

    if (reqUrl === '/api/translate' && req.method === 'POST') {
      try {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
        const result = await googleGtxTranslate(body.text || '', body.sourceLang || 'auto', body.targetLang || 'vi');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err?.message || 'Translate failed' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  server.on('error', () => {
    // Port might already be in use by another instance; ignore gracefully
  });

  server.listen(COMPANION_PORT, '0.0.0.0');
  return server;
}

function looksLikeSubtitleRequest(url, responseHeaders) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.toLowerCase();

  // Exclude obvious non-subtitle assets
  if (/\.(png|jpg|jpeg|gif|webp|svg|woff2?|ttf|css|js|ts|m4s|mp4|webm|mp3|aac|ico)(\?|$)/i.test(lower)) {
    return false;
  }

  // Known subtitle extensions & endpoints
  if (/\.(vtt|srt|ass|ssa|ttml|dfxp|sbv)(\?|$|#)/i.test(lower)) return true;
  if (lower.includes('youtube.com/api/timedtext')) return true;
  if (lower.includes('/timedtext') || lower.includes('subtitle') || lower.includes('caption')) {
    const ctHeader =
      responseHeaders?.['content-type']?.[0] ||
      responseHeaders?.['Content-Type']?.[0] ||
      '';
    if (/text\/vtt|subrip|ttml|xml|json|text\/plain/i.test(ctHeader)) {
      return true;
    }
  }

  const ctHeader =
    responseHeaders?.['content-type']?.[0] ||
    responseHeaders?.['Content-Type']?.[0] ||
    '';
  if (/text\/vtt|application\/x-subrip|application\/ttml\+xml/i.test(ctHeader)) {
    return true;
  }

  return false;
}

function guessSubtitleLabel(url) {
  try {
    const u = new URL(url);
    const lang = u.searchParams.get('lang') || u.searchParams.get('tlang') || u.searchParams.get('hl');
    const name = u.searchParams.get('name');
    if (url.includes('timedtext')) {
      return `YouTube CC${lang ? ` (${lang.toUpperCase()})` : ''}${name ? ` - ${name}` : ''}`;
    }
    const file = decodeURIComponent(u.pathname.split('/').pop() || '').slice(0, 42);
    return file || `Phụ đề Web (${u.hostname})`;
  } catch {
    return 'Phụ đề từ trang web';
  }
}

function setupWebviewSession() {
  const webSession = session.fromPartition(WEBVIEW_PARTITION);

  // Sniff subtitle tracks loaded by any streaming website
  webSession.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, (details) => {
    if (details.statusCode < 200 || details.statusCode >= 300) return;
    if (!looksLikeSubtitleRequest(details.url, details.responseHeaders)) return;

    const now = Date.now();
    const prev = recentSubtitleUrls.get(details.url) || 0;
    if (now - prev < 8000) return;
    recentSubtitleUrls.set(details.url, now);
    if (recentSubtitleUrls.size > 120) {
      const oldestKey = recentSubtitleUrls.keys().next().value;
      recentSubtitleUrls.delete(oldestKey);
    }

    const ctHeader =
      details.responseHeaders?.['content-type']?.[0] ||
      details.responseHeaders?.['Content-Type']?.[0] ||
      '';

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cineflow:subtitle-track-detected', {
        url: details.url,
        label: guessSubtitleLabel(details.url),
        mimeType: ctHeader,
        detectedAt: now,
      });
    }
  });

  // Enable Windows native loopback audio capture for getDisplayMedia in renderer
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        if (sources && sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' });
        } else {
          callback({});
        }
      } catch {
        callback({});
      }
    },
    { useSystemPicker: false }
  );
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#07090f',
    title: 'CineFlow — Xem Phim Web & Dịch Lời Thoại Chuẩn Nhất',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  mainWindow = win;

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (isDev) {
    win.loadURL(devUrl).catch(() => {
      win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    });
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
}

// Block annoying ad popups from movie websites inside <webview>, while allowing same-origin navigation
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;

  contents.setWindowOpenHandler(({ url }) => {
    if (!url || !/^https?:\/\//i.test(url)) {
      return { action: 'deny' };
    }
    if (popupBlockerEnabled) {
      // Check if it's same host as current page -> navigate in-place instead of opening spam window
      try {
        const currentHost = new URL(contents.getURL()).hostname.replace(/^www\./, '');
        const targetHost = new URL(url).hostname.replace(/^www\./, '');
        if (currentHost && targetHost && (targetHost === currentHost || targetHost.endsWith('.' + currentHost))) {
          contents.loadURL(url).catch(() => {});
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('cineflow:popup-blocked', { url });
        }
      } catch {
        // deny unknown popup
      }
      return { action: 'deny' };
    }
    contents.loadURL(url).catch(() => {});
    return { action: 'deny' };
  });
});

// --- IPC Handlers ---
ipcMain.handle('cineflow:translate', async (_event, { text, sourceLang, targetLang, prevContextLine }) => {
  return googleGtxTranslate(text, sourceLang, targetLang, prevContextLine);
});

ipcMain.handle('cineflow:transcribe-local', async (_event, { samples, language, modelSize }) => {
  return callWhisperWorker('transcribe', {
    samples,
    language,
    modelSize: modelSize || 'base',
  });
});

ipcMain.handle('cineflow:warmup-local-whisper', async (_event, { modelSize }) => {
  return callWhisperWorker('warmup', {
    modelSize: modelSize || 'base',
  });
});

ipcMain.handle('cineflow:reset-detected-lang', async () => {
  if (whisperWorker) {
    return callWhisperWorker('reset-lang', {});
  }
  return { ok: true };
});

ipcMain.handle('cineflow:capture-ocr-region', async (_event, { rect, language, force, returnImageBase64 }) => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) {
    return { text: '', unchanged: true, confidence: 0 };
  }
  const [winW, winH] = mainWindow.getContentSize();
  const x = Math.max(0, Math.min(winW - 20, Math.round(Number(rect?.x) || 0)));
  const y = Math.max(0, Math.min(winH - 20, Math.round(Number(rect?.y) || 0)));
  const width = Math.max(20, Math.min(winW - x, Math.round(Number(rect?.width) || 200)));
  const height = Math.max(20, Math.min(winH - y, Math.round(Number(rect?.height) || 80)));

  const nativeImg = await mainWindow.webContents.capturePage({ x, y, width, height });
  if (!nativeImg || nativeImg.isEmpty()) {
    return { text: '', unchanged: true, confidence: 0 };
  }

  const pngBuffer = nativeImg.toPNG();

  // If caller wants Gemini Vision 1-shot OCR, still run fast pixel-diff gate first so unchanged frames cost 0 API calls!
  if (returnImageBase64) {
    const diffRes = await callOcrWorker('recognize', {
      pngBuffer,
      language,
      force: Boolean(force),
      diffOnly: true,
    });
    if (diffRes?.unchanged) {
      return { text: '', unchanged: true, confidence: 0 };
    }
    const jpegBase64 = nativeImg.toJPEG(85).toString('base64');
    return { text: '', unchanged: false, confidence: 0, imageBase64: jpegBase64 };
  }

  return callOcrWorker('recognize', {
    pngBuffer,
    language: language || 'auto',
    force: Boolean(force),
    diffOnly: false,
  });
});

ipcMain.handle('cineflow:warmup-ocr', async (_event, { language }) => {
  return callOcrWorker('warmup', { language: language || 'auto' });
});

ipcMain.handle('cineflow:reset-ocr-state', async () => {
  if (ocrWorker) {
    return callOcrWorker('reset', {});
  }
  return { ok: true };
});

ipcMain.handle('cineflow:fetch-subtitle', async (_event, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('URL phụ đề không hợp lệ');
  }
  const webSession = session.fromPartition(WEBVIEW_PARTITION);
  const res = await webSession.fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) {
    // Fallback to net.fetch
    const fallback = await net.fetch(url);
    if (!fallback.ok) {
      throw new Error(`Không thể tải phụ đề (${fallback.status})`);
    }
    return {
      text: await fallback.text(),
      contentType: fallback.headers.get('content-type') || '',
    };
  }
  return {
    text: await res.text(),
    contentType: res.headers.get('content-type') || '',
  };
});

ipcMain.handle('cineflow:get-webview-preload', () => {
  return pathToFileURL(path.join(__dirname, 'webview-preload.cjs')).href;
});

ipcMain.handle('cineflow:set-popup-blocker', (_event, enabled) => {
  popupBlockerEnabled = Boolean(enabled);
  return popupBlockerEnabled;
});

ipcMain.handle('cineflow:openExternal', async (_event, url) => {
  if (typeof url === 'string' && /^(https?:|mailto:|magnet:)/i.test(url)) {
    await shell.openExternal(url);
  }
});

ipcMain.handle('cineflow:getLocalAddresses', async () => {
  return getLocalIPv4Addresses();
});

ipcMain.handle('cineflow:getCompanionInfo', async () => {
  const ips = getLocalIPv4Addresses();
  return {
    port: COMPANION_PORT,
    urls: ips.map((ip) => `http://${ip}:${COMPANION_PORT}`),
    clientCount: companionClients.size,
  };
});

ipcMain.handle('cineflow:companion-broadcast', async (_event, patch) => {
  companionState = {
    ...companionState,
    ...patch,
    updatedAt: Date.now(),
  };
  broadcastCompanionEvent('state', companionState);
  return { clientCount: companionClients.size };
});

app.whenReady().then(() => {
  setupWebviewSession();
  startCompanionServer();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (whisperWorker) {
    try {
      whisperWorker.kill();
    } catch {
      // ignore
    }
    whisperWorker = null;
  }
  if (ocrWorker) {
    try {
      ocrWorker.kill();
    } catch {
      // ignore
    }
    ocrWorker = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
