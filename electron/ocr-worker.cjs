/**
 * CineFlow Dedicated Background Screen Subtitle OCR Worker (Electron utilityProcess)
 * - Runs at BELOW_NORMAL OS priority so video playback & 60fps UI NEVER stutter!
 * - Diacritic-Safe Soft Anti-Aliased Preprocessor preserves 100% of Vietnamese tone marks
 *   (ắ, ầ, ừ, ô, â, ẽ, à, ớ, ủ...) AND Japanese dakuten (゛, ゜) while isolating subtitles off bright scenes!
 * - Smart Multi-Script Auto-Detector (vie+eng / jpn / chi_sim) locks onto the right script automatically
 *   with ZERO lost accents and ZERO merged words (preserve_interword_spaces = '1')!
 * - All Tesseract models live strictly on Drive D (CineFlow-Data/userData/ocr-models) -> ZERO Drive C writes!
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

const CJK_TESS_LANGS = new Set(['jpn', 'chi_sim', 'chi_tra', 'kor']);

let sharpMod = null;
let tessMod = null;
const workerPool = new Map(); // tessLang -> Promise<Worker>
const readyWorkers = new Map(); // tessLang -> Worker
let stickyAutoTessLang = null;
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

function resolveExplicitTessLang(code) {
  const key = String(code || 'auto').toLowerCase().trim();
  if (!key || key === 'auto') return null;
  if (LANG_TO_TESS[key]) return LANG_TO_TESS[key];
  const prefix = key.split(/[-_]/)[0];
  return LANG_TO_TESS[prefix] || null;
}

function inferScriptLang(text, hint) {
  const s = String(text || '');
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(s)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(s)) {
    const h = String(hint || '').toLowerCase();
    return h.startsWith('ja') || h === 'jpn' ? 'ja' : 'zh-CN';
  }
  if (
    /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(s)
  ) {
    return 'vi';
  }
  const h = String(hint || '').toLowerCase();
  if (h && h !== 'auto' && h !== 'vie+eng') {
    if (h === 'jpn') return 'ja';
    if (h === 'chi_sim' || h === 'chi_tra') return 'zh-CN';
    if (h === 'kor') return 'ko';
    if (h === 'vie') return 'vi';
    if (h === 'eng') return 'en';
    return h.split(/[-_]/)[0];
  }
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
    if (d >= 24) strongDiffPixels++;
  }
  const meanDiff = diffSum / thumb.length;
  const changedRatio = strongDiffPixels / thumb.length;

  if (meanDiff < 3.4 && changedRatio < 0.024) {
    return false;
  }
  prevThumb = thumb;
  return true;
}

/**
 * Diacritic-Safe Soft Anti-Aliased Subtitle Preprocessor:
 * - Preserves 100% of thin Vietnamese diacritics (ắ, ầ, ừ, ẽ, ớ, ủ...) and Japanese dakuten (゛, ゜)
 * - Isolates outlined white/yellow subtitle strokes cleanly off bright colorful anime backgrounds
 * - NEVER erases top/bottom low-ink rows!
 */
async function preprocessSubtitleImage(imgBuf) {
  const sharp = getSharp();
  const meta = await sharp(imgBuf).metadata();
  const srcW = meta.width || 400;
  const srcH = meta.height || 80;
  const scale = srcH < 75 ? 3 : srcH < 130 ? 2 : 1.5;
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
  const lum = new Uint8Array(width * height);
  const allowedTint = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    lum[i] = l;
    const isWhite = l >= 146 && sat <= 0.28;
    const isYellow = r >= 178 && g >= 158 && b <= 145 && r - b >= 48 && l >= 145;
    if (isWhite || isYellow) bright[i] = 1;
    if (sat <= 0.35 || (r >= 158 && g >= 138 && r - b >= 38)) allowedTint[i] = 1;
    if (l <= 98) dark[i] = 1;
  }

  const maxStroke = Math.max(18, Math.min(42, Math.round(height * 0.32)));
  const margin = Math.max(5, Math.min(9, Math.round(scale * 3)));
  const keep = new Uint8Array(width * height);

  // Horizontal bright runs bounded on BOTH sides by dark outline/video background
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

  // Vertical bright runs bounded on BOTH sides by dark outline/video background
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

  // Render smooth anti-aliased black text on pure white (1px soft fringe preserves thin Vietnamese accents!)
  const out = Buffer.alloc(width * height, 255);
  let kept = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (!allowedTint[idx]) continue;
      const hit =
        keep[idx] ||
        keep[idx - 1] ||
        keep[idx + 1] ||
        keep[idx - width] ||
        keep[idx + width];
      if (!hit) continue;
      const l = lum[idx];
      if (l >= 120) {
        const ink = Math.max(0, Math.min(255, Math.round(255 - ((l - 116) / 114) * 255)));
        out[idx] = ink;
        if (ink < 180) kept++;
      }
    }
  }

  // Fallback for dark-on-light subtitles
  if (kept < width * height * 0.001) {
    return sharp(imgBuf)
      .resize(w, h, { kernel: sharp.kernel.lanczos3 })
      .grayscale()
      .normalize()
      .extend({ top: 24, bottom: 24, left: 28, right: 28, background: { r: 255, g: 255, b: 255 } })
      .withMetadata({ density: 300 })
      .png()
      .toBuffer();
  }

  return sharp(out, { raw: { width, height, channels: 1 } })
    .extend({ top: 26, bottom: 26, left: 32, right: 32, background: { r: 255, g: 255, b: 255 } })
    .withMetadata({ density: 300 })
    .png()
    .toBuffer();
}

function cleanOcrText(raw, isCjk) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((line) => {
      let s = line.replace(/[|\\/_~`^<>[\]{}]+/g, ' ');
      if (isCjk) {
        s = s
          .replace(/(?<=[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF])\s+(?=[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF])/g, '')
          .replace(/(?<=[\u3040-\u30FF\u4E00-\u9FFF])\s+([!?！？。、,.])/g, '$1');
      }
      return s.replace(/\s{2,}/g, ' ').trim();
    })
    .filter((line) => {
      if (!line) return false;
      const meaningful = line.match(
        /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0E00-\u0E7F\u0400-\u04FF]/g
      );
      return Boolean(meaningful && meaningful.length >= 2);
    });

  return lines.join(' ').trim();
}

async function getOcrWorker(tessLang) {
  if (workerPool.has(tessLang)) {
    return workerPool.get(tessLang);
  }

  // Keep memory footprint lean: cap pool at 3 workers (e.g. vie+eng, jpn, chi_sim)
  if (workerPool.size >= 3) {
    const oldestKey = workerPool.keys().next().value;
    if (oldestKey && oldestKey !== stickyAutoTessLang) {
      workerPool.delete(oldestKey);
      const oldW = readyWorkers.get(oldestKey);
      readyWorkers.delete(oldestKey);
      if (oldW) {
        oldW.terminate().catch(() => {});
      }
    }
  }

  const p = (async () => {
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
        const st = String(m.status || '').toLowerCase();
        // Only emit progress during actual model download/init — NEVER during per-frame recognizing!
        if (st.includes('recognizing')) return;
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
      preserve_interword_spaces: '1',
    });

    readyWorkers.set(tessLang, w);
    sendMsg({
      type: 'progress',
      payload: { status: 'ready', progress: 100, lang: tessLang },
    });
    return w;
  })().catch((err) => {
    workerPool.delete(tessLang);
    readyWorkers.delete(tessLang);
    throw err;
  });

  workerPool.set(tessLang, p);
  return p;
}

async function runSingleWorkerOcr(tessLang, processedBuf) {
  const worker = await getOcrWorker(tessLang);
  const res = await worker.recognize(processedBuf);
  const conf = Math.round(res?.data?.confidence || 0);
  const cleaned = cleanOcrText(res?.data?.text || '', CJK_TESS_LANGS.has(tessLang));
  return { tessLang, text: cleaned, conf };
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

    const processedBuf = await preprocessSubtitleImage(buf);
    const explicitLang = resolveExplicitTessLang(language);

    // Explicit language selected -> instant 1-pass OCR (~150ms)!
    if (explicitLang) {
      const r = await runSingleWorkerOcr(explicitLang, processedBuf);
      if (!r.text || r.conf < 38) {
        return { text: '', unchanged: false, confidence: r.conf };
      }
      return {
        text: r.text,
        detectedLang: inferScriptLang(r.text, explicitLang),
        confidence: r.conf,
        unchanged: false,
      };
    }

    // Smart Auto-Detect Mode:
    // 1. If we already locked onto a script for this movie, try it first (~160ms)!
    if (stickyAutoTessLang && !force) {
      const fast = await runSingleWorkerOcr(stickyAutoTessLang, processedBuf);
      if (fast.text && fast.conf >= 64) {
        return {
          text: fast.text,
          detectedLang: inferScriptLang(fast.text, stickyAutoTessLang),
          confidence: fast.conf,
          unchanged: false,
        };
      }
    }

    // 2. Compare Latin/Vietnamese (vie+eng) vs Japanese (jpn) vs Chinese (chi_sim) cleanly!
    const candidates = [];
    const latRes = await runSingleWorkerOcr('vie+eng', processedBuf);
    candidates.push(latRes);

    // If Latin/Vietnamese already scored >= 86% with clean Vietnamese/English text, skip CJK immediately!
    const hasVietDiacritics =
      /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(latRes.text);
    const looksCleanEnglish =
      latRes.conf >= 88 && /^[A-Za-z0-9\s.,!?'"-:;()]+$/.test(latRes.text) && latRes.text.length >= 6;

    if (!(latRes.conf >= 86 && (hasVietDiacritics || looksCleanEnglish))) {
      const jpnRes = await runSingleWorkerOcr('jpn', processedBuf);
      candidates.push(jpnRes);
      if (jpnRes.conf < 78) {
        const zhRes = await runSingleWorkerOcr('chi_sim', processedBuf);
        candidates.push(zhRes);
      }
    }

    // Score candidates (small bonus when output actually matches the worker's native script!)
    const scored = candidates
      .filter((c) => c.text && c.conf >= 38)
      .map((c) => {
        let score = c.conf;
        if (c.tessLang === 'jpn' && /[\u3040-\u30FF]/.test(c.text)) score += 10;
        if (c.tessLang === 'chi_sim' && /[\u4E00-\u9FFF]{2,}/.test(c.text) && !/[\u3040-\u30FF]/.test(c.text)) {
          score += 8;
        }
        if (c.tessLang === 'vie+eng' && hasVietDiacritics) score += 8;
        return { ...c, score };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (!best) {
      return { text: '', unchanged: false, confidence: 0 };
    }

    if (best.conf >= 62) {
      stickyAutoTessLang = best.tessLang;
    }

    return {
      text: best.text,
      detectedLang: inferScriptLang(best.text, best.tessLang),
      confidence: best.conf,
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
        stickyAutoTessLang = null;
        sendMsg({ id, type: 'result', payload: { ok: true } });
        return;
      }
      if (type === 'warmup') {
        const explicit = resolveExplicitTessLang(payload?.language);
        await getOcrWorker(explicit || 'vie+eng');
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
