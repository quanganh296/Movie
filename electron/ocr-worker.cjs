/**
 * CineFlow Dedicated Background Screen Subtitle OCR Worker (Electron utilityProcess)
 * - Runs at BELOW_NORMAL OS priority so video playback & 60fps UI NEVER stutter!
 * - Fast 64x16 frame pixel-diff gate skips unchanged frames in ~1ms (0% OCR CPU when subtitle stays same!).
 * - Bounded Stroke Run Preprocessor isolates outlined white/yellow movie subtitles cleanly off bright anime scenes.
 * - All Tesseract language models live strictly on Drive D (CineFlow-Data/userData/ocr-models) -> ZERO Drive C writes!
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // ignore
}

process.on('uncaughtException', (err) => {
  sendMsg({ type: 'log', level: 'error', message: `OCR worker uncaught: ${err?.message || err}` });
});
process.on('unhandledRejection', (err) => {
  sendMsg({ type: 'log', level: 'error', message: `OCR worker rejection: ${err?.message || err}` });
});

const ocrCacheDir =
  process.env.CINEFLOW_OCR_CACHE ||
  path.join(__dirname, '..', 'CineFlow-Data', 'userData', 'ocr-models');

const LANG_TO_TESS = {
  auto: 'jpn+eng',
  ja: 'jpn',
  'ja-jp': 'jpn',
  zh: 'chi_sim',
  'zh-cn': 'chi_sim',
  'zh-tw': 'chi_tra',
  'zh-hk': 'chi_tra',
  ko: 'kor',
  'ko-kr': 'kor',
  en: 'eng',
  'en-us': 'eng',
  th: 'tha',
  'th-th': 'tha',
  vi: 'vie',
  'vi-vn': 'vie',
  fr: 'fra',
  'fr-fr': 'fra',
  es: 'spa',
  'es-es': 'spa',
  de: 'deu',
  'de-de': 'deu',
  ru: 'rus',
  'ru-ru': 'rus',
};

let sharpMod = null;
let tessMod = null;
let activeTessLang = null;
let activeWorker = null;
let workerPromise = null;
let prevThumb = null;
let ocrChain = Promise.resolve();

function sendMsg(msg) {
  try {
    if (process.parentPort) {
      process.parentPort.postMessage(msg);
    }
  } catch {
    // ignore
  }
}

function getSharp() {
  if (!sharpMod) sharpMod = require('sharp');
  return sharpMod;
}

function getTesseract() {
  if (!tessMod) tessMod = require('tesseract.js');
  return tessMod;
}

function resolveTessLang(code) {
  const key = String(code || 'auto').toLowerCase().trim();
  if (LANG_TO_TESS[key]) return LANG_TO_TESS[key];
  const prefix = key.split(/[-_]/)[0];
  return LANG_TO_TESS[prefix] || 'jpn+eng';
}

function inferScriptLang(text, hint) {
  const s = String(text || '');
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(s)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(s)) {
    const h = String(hint || '').toLowerCase();
    return h.startsWith('ja') ? 'ja' : 'zh-CN';
  }
  if (
    /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(s)
  ) {
    return 'vi';
  }
  const h = String(hint || '').toLowerCase();
  if (h && h !== 'auto') return h.split(/[-_]/)[0];
  return 'en';
}

async function checkFrameChanged(imgBuf, force) {
  const sharp = getSharp();
  const thumb = await sharp(imgBuf)
    .resize(64, 16, { fit: 'fill' })
    .grayscale()
    .raw()
    .toBuffer();

  if (force || !prevThumb || prevThumb.length !== thumb.length) {
    prevThumb = thumb;
    return true;
  }

  let diffSum = 0;
  let strongDiffPixels = 0;
  for (let i = 0; i < thumb.length; i++) {
    const d = Math.abs(thumb[i] - prevThumb[i]);
    diffSum += d;
    if (d >= 26) strongDiffPixels++;
  }
  const meanDiff = diffSum / thumb.length;
  const changedRatio = strongDiffPixels / thumb.length;

  // Trigger OCR only when subtitle strip visually changes (ignore tiny compression flicker!)
  if (meanDiff < 3.6 && changedRatio < 0.025) {
    return false;
  }
  prevThumb = thumb;
  return true;
}

/**
 * Bounded Stroke Run Subtitle Preprocessor:
 * Extracts crisp outlined white/yellow movie subtitles off complex anime/movie backgrounds!
 */
async function preprocessSubtitleImage(imgBuf) {
  const sharp = getSharp();
  const meta = await sharp(imgBuf).metadata();
  const srcW = meta.width || 400;
  const srcH = meta.height || 80;
  const scale = srcH < 95 ? 2 : 1.5;
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const { data, info } = await sharp(imgBuf)
    .resize(w, h, { kernel: sharp.kernel.lanczos3 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const bright = new Uint8Array(width * height);
  const dark = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const isWhite = l >= 170 && sat <= 0.36;
    const isYellow = r >= 178 && g >= 158 && b <= 145 && l >= 148;
    if (isWhite || isYellow) bright[i] = 1;
    if (l <= 105) dark[i] = 1;
  }

  const maxStroke = Math.max(16, Math.min(34, Math.round(height * 0.28)));
  const margin = 6;
  const keep = new Uint8Array(width * height);

  // Horizontal bright runs directly bracketed by dark outline
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let x = 0;
    while (x < width) {
      if (!bright[row + x]) {
        x++;
        continue;
      }
      const x0 = x;
      while (x < width && bright[row + x]) x++;
      const x1 = x - 1;
      if (x1 - x0 + 1 <= maxStroke) {
        let darkL = false;
        let darkR = false;
        for (let k = 1; k <= margin && x0 - k >= 0; k++) {
          if (dark[row + x0 - k]) {
            darkL = true;
            break;
          }
        }
        for (let k = 1; k <= margin && x1 + k < width; k++) {
          if (dark[row + x1 + k]) {
            darkR = true;
            break;
          }
        }
        if (darkL && darkR) {
          for (let px = x0; px <= x1; px++) keep[row + px] = 1;
        }
      }
    }
  }

  // Vertical bright runs directly bracketed by dark outline
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      if (!bright[y * width + x]) {
        y++;
        continue;
      }
      const y0 = y;
      while (y < height && bright[y * width + x]) y++;
      const y1 = y - 1;
      if (y1 - y0 + 1 <= maxStroke) {
        let darkT = false;
        let darkB = false;
        for (let k = 1; k <= margin && y0 - k >= 0; k++) {
          if (dark[(y0 - k) * width + x]) {
            darkT = true;
            break;
          }
        }
        for (let k = 1; k <= margin && y1 + k < height; k++) {
          if (dark[(y1 + k) * width + x]) {
            darkB = true;
            break;
          }
        }
        if (darkT && darkB) {
          for (let py = y0; py <= y1; py++) keep[py * width + x] = 1;
        }
      }
    }
  }

  // Despeckle isolated pixels & compute horizontal ink projection to eliminate stray edge clutter
  const out = Buffer.alloc(width * height, 255);
  const rowCounts = new Int32Array(height);
  let kept = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    let rc = 0;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (!keep[idx]) continue;
      if (keep[idx - 1] + keep[idx + 1] + keep[idx - width] + keep[idx + width] >= 2) {
        out[idx] = 0;
        rc++;
        kept++;
      }
    }
    rowCounts[y] = rc;
  }

  // Fallback for dark-on-light or un-outlined subtitles inside semi-opaque boxes
  if (kept < width * height * 0.0014) {
    return sharp(imgBuf)
      .resize(w, h, { kernel: sharp.kernel.lanczos3 })
      .grayscale()
      .normalize()
      .extend({ top: 20, bottom: 20, left: 24, right: 24, background: { r: 255, g: 255, b: 255 } })
      .withMetadata({ density: 300 })
      .png()
      .toBuffer();
  }

  // Clear isolated noisy rows with tiny ink density (< 0.4% of row width)
  const minRowInk = Math.max(4, Math.round(width * 0.004));
  for (let y = 0; y < height; y++) {
    if (rowCounts[y] > 0 && rowCounts[y] < minRowInk) {
      out.fill(255, y * width, (y + 1) * width);
    }
  }

  return sharp(out, { raw: { width, height, channels: 1 } })
    .extend({ top: 24, bottom: 24, left: 28, right: 28, background: { r: 255, g: 255, b: 255 } })
    .withMetadata({ density: 300 })
    .png()
    .toBuffer();
}

function cleanOcrText(raw) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/[|\\/_~`^<>[\]{}]+/g, ' ')
        .replace(/(?<=[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF])\s+(?=[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF])/g, '')
        .replace(/(?<=[\u3040-\u30FF\u4E00-\u9FFF])\s+([!?！？。、,.])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim()
    )
    .filter((line) => {
      if (!line) return false;
      // Keep only lines containing real CJK/Latin/Thai/Cyrillic letters (drop pure punctuation noise!)
      const meaningful = line.match(/[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0E00-\u0E7F\u0400-\u04FF]/g);
      return Boolean(meaningful && meaningful.length >= 2);
    });

  return lines.join(' ').trim();
}

async function getOcrWorker(tessLang) {
  if (workerPromise && activeTessLang === tessLang) {
    return workerPromise;
  }

  if (activeWorker) {
    try {
      await activeWorker.terminate();
    } catch {
      // ignore
    }
    activeWorker = null;
  }

  activeTessLang = tessLang;
  workerPromise = (async () => {
    fs.mkdirSync(ocrCacheDir, { recursive: true });
    const { createWorker, OEM, PSM } = getTesseract();
    sendMsg({
      type: 'progress',
      payload: { status: 'loading', progress: 15, lang: tessLang },
    });

    const w = await createWorker(tessLang, OEM.LSTM_ONLY, {
      cachePath: ocrCacheDir,
      logger: (m) => {
        if (!m || typeof m.progress !== 'number') return;
        sendMsg({
          type: 'progress',
          payload: {
            status: m.status || 'loading',
            progress: Math.round(m.progress * 100),
            lang: tessLang,
          },
        });
      },
    });

    await w.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '0',
    });

    activeWorker = w;
    sendMsg({
      type: 'progress',
      payload: { status: 'ready', progress: 100, lang: tessLang },
    });
    return w;
  })().catch((err) => {
    workerPromise = null;
    activeTessLang = null;
    throw err;
  });

  return workerPromise;
}

function handleRecognize({ pngBuffer, language, force, diffOnly }) {
  const job = ocrChain.then(async () => {
    const buf = Buffer.isBuffer(pngBuffer) ? pngBuffer : Buffer.from(pngBuffer);
    if (!buf || buf.length < 100) {
      return { text: '', unchanged: true, confidence: 0 };
    }

    const changed = await checkFrameChanged(buf, Boolean(force));
    if (!changed) {
      return { text: '', unchanged: true, confidence: 0 };
    }

    if (diffOnly) {
      return { text: '', unchanged: false, confidence: 0 };
    }

    const tessLang = resolveTessLang(language);
    const [worker, processedBuf] = await Promise.all([
      getOcrWorker(tessLang),
      preprocessSubtitleImage(buf),
    ]);

    const res = await worker.recognize(processedBuf);
    const conf = Math.round(res?.data?.confidence || 0);
    const cleaned = cleanOcrText(res?.data?.text || '');

    if (!cleaned || conf < 34) {
      return { text: '', unchanged: false, confidence: conf };
    }

    return {
      text: cleaned,
      detectedLang: inferScriptLang(cleaned, language),
      confidence: conf,
      unchanged: false,
    };
  });

  ocrChain = job.catch(() => {});
  return job;
}

if (process.parentPort) {
  process.parentPort.on('message', async (ev) => {
    const msg = ev.data || {};
    const { id, type, payload } = msg;
    try {
      if (type === 'reset') {
        prevThumb = null;
        sendMsg({ id, type: 'result', payload: { ok: true } });
        return;
      }
      if (type === 'warmup') {
        const tessLang = resolveTessLang(payload?.language);
        await getOcrWorker(tessLang);
        sendMsg({ id, type: 'result', payload: { ready: true } });
        return;
      }
      if (type === 'recognize') {
        const result = await handleRecognize(payload || {});
        sendMsg({ id, type: 'result', payload: result });
        return;
      }
    } catch (err) {
      sendMsg({ id, type: 'error', error: err?.message || String(err) });
    }
  });
}
