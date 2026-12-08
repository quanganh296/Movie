/**
 * CineFlow Built-in Free Local Whisper Speech-to-Text Engine (PC Desktop Electron)
 * Runs 100% locally via @huggingface/transformers + native ONNX Runtime (Windows x64).
 * ZERO API KEY REQUIRED • 100% FREE • 99 LANGUAGES
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MODEL_MAP = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
};

const LANG_MAP = {
  en: 'english',
  ja: 'japanese',
  ko: 'korean',
  zh: 'chinese',
  fr: 'french',
  es: 'spanish',
  th: 'thai',
  de: 'german',
  vi: 'vietnamese',
  ru: 'russian',
  it: 'italian',
  pt: 'portuguese',
  id: 'indonesian',
};

let cachedModelId = null;
let cachedPipelinePromise = null;
let inferenceChain = Promise.resolve();

function normalizeWhisperLanguage(code) {
  if (!code || code === 'auto') return undefined;
  const prefix = String(code).toLowerCase().split(/[-_]/)[0];
  return LANG_MAP[prefix] || undefined;
}

function cleanWhisperHallucinations(raw) {
  const text = String(raw || '')
    .replace(/\[BLANK_AUDIO\]/gi, '')
    .replace(/\[MUSIC\]/gi, '')
    .replace(/\(music\)/gi, '')
    .replace(/♪+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  // Common Whisper short silence/noise hallucinations
  if (
    /^(you|you\.|thank you\.?|thanks for watching\.?|thanks\.?|bye\.?|subtitles by.*|amara\.org.*|\.+|,+|-+|_+|\?+|!+|uh+|um+|hm+)$/i.test(
      text
    )
  ) {
    return '';
  }

  return text;
}

async function getWhisperPipeline(modelSize = 'tiny', onProgress) {
  const modelId = MODEL_MAP[modelSize] || MODEL_MAP.tiny;

  if (cachedPipelinePromise && cachedModelId === modelId) {
    return cachedPipelinePromise;
  }

  cachedModelId = modelId;
  cachedPipelinePromise = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    // Persist model cache strictly inside app's local userData folder (Drive D, never Drive C!)
    const whisperCacheDir = path.join(app.getPath('userData'), 'whisper-models');
    fs.mkdirSync(whisperCacheDir, { recursive: true });
    env.cacheDir = whisperCacheDir;
    env.allowLocalModels = true;
    env.allowRemoteModels = true;

    const fileProgress = new Map();

    const asr = await pipeline('automatic-speech-recognition', modelId, {
      dtype: {
        encoder_model: 'fp32',
        decoder_model_merged: 'q4',
      },
      device: 'cpu',
      progress_callback: (info) => {
        if (!onProgress || !info) return;
        const fileKey = info.file || 'model';
        if (typeof info.progress === 'number') {
          fileProgress.set(fileKey, Math.min(100, Math.max(0, info.progress)));
        } else if (info.status === 'done') {
          fileProgress.set(fileKey, 100);
        }

        const values = Array.from(fileProgress.values());
        const avg =
          values.length > 0
            ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
            : 0;

        onProgress({
          status: info.status || 'loading',
          file: info.file || '',
          progress: avg,
          modelId,
        });
      },
    });

    onProgress?.({
      status: 'ready',
      file: '',
      progress: 100,
      modelId,
    });

    return asr;
  })().catch((err) => {
    cachedPipelinePromise = null;
    cachedModelId = null;
    throw err;
  });

  return cachedPipelinePromise;
}

function transcribeLocalPcm({ samples, language, modelSize = 'tiny', onProgress }) {
  const job = inferenceChain.then(async () => {
    let float32;
    if (samples instanceof Float32Array) {
      float32 = samples;
    } else if (ArrayBuffer.isView(samples)) {
      float32 = new Float32Array(samples.buffer, samples.byteOffset, Math.floor(samples.byteLength / 4));
    } else if (Array.isArray(samples)) {
      float32 = Float32Array.from(samples);
    } else {
      throw new Error('Dữ liệu âm thanh không hợp lệ.');
    }

    if (float32.length < 4000) {
      return { text: '' };
    }

    const asr = await getWhisperPipeline(modelSize, onProgress);
    const whisperLang = normalizeWhisperLanguage(language);

    const options = {
      task: 'transcribe',
      chunk_length_s: 15,
      stride_length_s: 2,
    };
    if (whisperLang) {
      options.language = whisperLang;
    }

    const output = await asr(float32, options);
    const rawText = Array.isArray(output) ? output.map((o) => o?.text || '').join(' ') : output?.text || '';
    const cleaned = cleanWhisperHallucinations(rawText);
    return { text: cleaned };
  });

  // Keep queue alive even if a single chunk errors
  inferenceChain = job.catch(() => {});
  return job;
}

module.exports = {
  transcribeLocalPcm,
  getWhisperPipeline,
};
