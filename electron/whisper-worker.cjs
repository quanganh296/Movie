/**
 * CineFlow Dedicated Background Whisper Worker (Electron utilityProcess)
 * Runs Mel-spectrogram DSP + ONNX Runtime INT8 Whisper in an isolated OS process
 * so the main window, embedded movie player, and 60fps animations NEVER stutter ("khựng")!
 *
 * ZERO API KEY • TRUE 99-LANGUAGE AUTO-DETECT • SINGLE-PASS ENCODER REUSE
 * Cache directory is passed from main.cjs strictly on Drive D (CineFlow-Data/userData/whisper-models).
 */
const fs = require('fs');
const path = require('path');

const MODEL_MAP = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
};

const LANG_TO_WHISPER_CODE = {
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  zh: 'zh',
  fr: 'fr',
  es: 'es',
  th: 'th',
  de: 'de',
  vi: 'vi',
  ru: 'ru',
  it: 'it',
  pt: 'pt',
  id: 'id',
  hi: 'hi',
  ar: 'ar',
  tr: 'tr',
};

const WHISPER_TO_TRANSLATOR_LANG = {
  zh: 'zh-CN',
  ja: 'ja',
  ko: 'ko',
  en: 'en',
  th: 'th',
  fr: 'fr',
  es: 'es',
  de: 'de',
  vi: 'vi',
  ru: 'ru',
  it: 'it',
  pt: 'pt',
  id: 'id',
};

const whisperCacheDir = process.env.CINEFLOW_WHISPER_CACHE || path.join(__dirname, '..', 'CineFlow-Data', 'userData', 'whisper-models');

let cachedModelId = null;
let cachedPipelinePromise = null;
let cachedTransformersModule = null;
let inferenceChain = Promise.resolve();

// Sticky auto-language voter (resets on movie/URL change or manual reset)
let stickyVotes = [];
let stickyLang = null;
let chunksSinceRedetect = 0;

function resetDetectedLanguage() {
  stickyVotes = [];
  stickyLang = null;
  chunksSinceRedetect = 0;
}

function normalizeRequestedWhisperCode(code) {
  if (!code || code === 'auto') return null;
  const prefix = String(code).toLowerCase().split(/[-_]/)[0];
  return LANG_TO_WHISPER_CODE[prefix] || null;
}

function inferLangFromUnicodeScript(text) {
  if (!text) return null;
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(text)) {
    return 'vi';
  }
  return null;
}

function cleanWhisperHallucinations(raw) {
  const text = String(raw || '')
    .replace(/\[BLANK_AUDIO\]/gi, '')
    .replace(/\[MUSIC\]/gi, '')
    .replace(/\[APPLAUSE\]/gi, '')
    .replace(/\[LAUGHTER\]/gi, '')
    .replace(/\(music\)/gi, '')
    .replace(/♪+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  const hallucinationPatterns = [
    /^(you|you\.|thank you\.?|thanks for watching\.?|thanks\.?|bye\.?|okay\.?|yeah\.?|oh\.?|hmm+\.?|uh+\.?|um+\.?|subtitles by.*|amara\.org.*|please subscribe.*|like and subscribe.*)$/i,
    /^(ご視聴ありがとうございました|ご視聴ありがとうございます|ありがとうございました|チャンネル登録.*|お疲れ様でした|お疲れさまでした|さて、?この動画を見てくれてありがとう.*|字幕.*|ん+|あ+|え+)$/,
    /^(谢谢观看|感谢观看|感谢收看|请不吝点赞.*|订阅.*|字幕由.*|谢谢大家|再见|嗯+|啊+)$/,
    /^(시청해\s*주셔서\s*감사합니다|구독.*|좋아요.*|감사합니다\.?|MBC\s*뉴스.*|KBS\s*뉴스.*|자막.*)$/,
    /^(cảm ơn các bạn đã xem.*|hãy đăng ký kênh.*|đăng ký kênh.*)$/i,
    /^[.,!?;:~…\-_'"()\[\]\s]+$/,
  ];

  for (const pat of hallucinationPatterns) {
    if (pat.test(text)) return '';
  }

  if (text.length >= 6 && /^(.)\1{4,}$/.test(text.replace(/\s+/g, ''))) {
    return '';
  }

  return text;
}

function sendMsg(msg) {
  if (process.parentPort) {
    process.parentPort.postMessage(msg);
  }
}

async function getWhisperPipeline(modelSize = 'base') {
  const modelId = MODEL_MAP[modelSize] || MODEL_MAP.base;

  if (cachedPipelinePromise && cachedModelId === modelId) {
    return cachedPipelinePromise;
  }

  cachedModelId = modelId;
  cachedPipelinePromise = (async () => {
    const mod = await import('@huggingface/transformers');
    cachedTransformersModule = mod;
    const { pipeline, env } = mod;

    fs.mkdirSync(whisperCacheDir, { recursive: true });
    env.cacheDir = whisperCacheDir;
    env.allowLocalModels = true;
    env.allowRemoteModels = true;

    const fileProgress = new Map();

    const asr = await pipeline('automatic-speech-recognition', modelId, {
      dtype: {
        encoder_model: 'q8',
        decoder_model_merged: 'q8',
      },
      device: 'cpu',
      progress_callback: (info) => {
        if (!info) return;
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
        sendMsg({
          type: 'progress',
          payload: {
            status: info.status || 'loading',
            file: info.file || '',
            progress: avg,
            modelId,
          },
        });
      },
    });

    sendMsg({
      type: 'progress',
      payload: {
        status: 'ready',
        file: '',
        progress: 100,
        modelId,
      },
    });

    return asr;
  })().catch((err) => {
    cachedPipelinePromise = null;
    cachedModelId = null;
    throw err;
  });

  return cachedPipelinePromise;
}

async function runSinglePassWhisper(asr, float32, requestedLangCode) {
  const model = asr.model;
  const gc = model.generation_config;
  const tok = asr.tokenizer;
  const Tensor = cachedTransformersModule.Tensor;

  const { input_features } = await asr.processor(float32);
  const encKwargs = await model._prepare_encoder_decoder_kwargs_for_generation({
    inputs_tensor: input_features,
    model_inputs: { input_features },
    model_input_name: 'input_features',
    generation_config: gc,
  });
  const encoderOutputs = encKwargs.encoder_outputs;

  const startId = gc.decoder_start_token_id;
  const noSpeechId = (gc.no_timestamps_token_id || 50363) - 1;

  let chosenLang = requestedLangCode;
  let langConfidence = 1.0;

  const shouldRunDetectStep = !chosenLang && (!stickyLang || chunksSinceRedetect >= 7);

  if (shouldRunDetectStep || !requestedLangCode) {
    const decIds = new Tensor('int64', BigInt64Array.from([BigInt(startId)]), [1, 1]);
    const fwd = await model.forward({
      encoder_outputs: encoderOutputs,
      decoder_input_ids: decIds,
    });
    const logits = fwd.logits.data;
    const vocabSize = logits.length;

    let maxAll = -Infinity;
    for (let i = 0; i < vocabSize; i++) {
      if (logits[i] > maxAll) maxAll = logits[i];
    }
    let sumAll = 0;
    for (let i = 0; i < vocabSize; i++) {
      sumAll += Math.exp(logits[i] - maxAll);
    }
    const noSpeechProb =
      noSpeechId >= 0 && noSpeechId < vocabSize
        ? Math.exp(logits[noSpeechId] - maxAll) / sumAll
        : 0;

    if (noSpeechProb > 0.6) {
      return { text: '', detectedLang: stickyLang || 'auto', confidence: 0, skipped: 'nospeech' };
    }

    if (!chosenLang) {
      const langEntries = Object.entries(gc.lang_to_id || {});
      let bestLang = 'en';
      let bestLogit = -Infinity;
      for (const [tokStr, id] of langEntries) {
        if (logits[id] > bestLogit) {
          bestLogit = logits[id];
          bestLang = tokStr.replace(/^<\||\|>$/g, '');
        }
      }
      let langExpSum = 0;
      for (const [, id] of langEntries) {
        langExpSum += Math.exp(logits[id] - bestLogit);
      }
      langConfidence = 1 / Math.max(1, langExpSum);

      if (langConfidence >= 0.42) {
        stickyVotes.push(bestLang);
        if (stickyVotes.length > 4) stickyVotes.shift();
        const counts = {};
        for (const v of stickyVotes) counts[v] = (counts[v] || 0) + 1;
        const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
        if (top && top[1] >= 2) {
          stickyLang = top[0];
          chunksSinceRedetect = 0;
        }
        chosenLang = bestLang;
      } else if (stickyLang) {
        chosenLang = stickyLang;
      } else if (langConfidence < 0.25) {
        return { text: '', detectedLang: 'auto', confidence: langConfidence, skipped: 'low-conf' };
      } else {
        chosenLang = bestLang;
      }
    }
  } else if (!chosenLang && stickyLang) {
    chosenLang = stickyLang;
    chunksSinceRedetect++;
  }

  // Fast greedy decoding with anti-repetition
  const outIds = await model.generate({
    inputs: input_features,
    encoder_outputs: encoderOutputs,
    language: chosenLang,
    task: 'transcribe',
    max_new_tokens: 64,
    num_beams: 1,
    do_sample: false,
    no_repeat_ngram_size: 3,
    repetition_penalty: 1.15,
  });

  const decodedArr = tok.batch_decode(outIds, { skip_special_tokens: true });
  const rawText = Array.isArray(decodedArr) ? decodedArr.join(' ') : String(decodedArr || '');
  const cleaned = cleanWhisperHallucinations(rawText);

  const scriptLang = inferLangFromUnicodeScript(cleaned);
  const finalWhisperCode = scriptLang || chosenLang || 'en';
  const translatorLang = WHISPER_TO_TRANSLATOR_LANG[finalWhisperCode] || finalWhisperCode;

  return {
    text: cleaned,
    detectedLang: translatorLang,
    confidence: Number(langConfidence.toFixed(2)),
  };
}

function handleTranscribe({ samples, language, modelSize = 'base' }) {
  const job = inferenceChain.then(async () => {
    let float32;
    if (samples instanceof Float32Array) {
      float32 = samples;
    } else if (ArrayBuffer.isView(samples)) {
      float32 = new Float32Array(
        samples.buffer,
        samples.byteOffset,
        Math.floor(samples.byteLength / 4)
      );
    } else if (Array.isArray(samples)) {
      float32 = Float32Array.from(samples);
    } else {
      throw new Error('Dữ liệu âm thanh không hợp lệ.');
    }

    if (float32.length < 3600) {
      return { text: '', detectedLang: stickyLang || 'auto', confidence: 0 };
    }

    let peak = 0;
    for (let i = 0; i < float32.length; i++) {
      const a = Math.abs(float32[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.008) {
      return { text: '', detectedLang: stickyLang || 'auto', confidence: 0 };
    }

    let prepared = float32;
    if (peak < 0.28) {
      const gain = Math.min(4.5, 0.5 / peak);
      prepared = new Float32Array(float32.length);
      for (let i = 0; i < float32.length; i++) {
        prepared[i] = Math.max(-1, Math.min(1, float32[i] * gain));
      }
    }

    const asr = await getWhisperPipeline(modelSize);
    const requestedCode = normalizeRequestedWhisperCode(language);
    return runSinglePassWhisper(asr, prepared, requestedCode);
  });

  inferenceChain = job.catch(() => {});
  return job;
}

if (process.parentPort) {
  process.parentPort.on('message', async (ev) => {
    const msg = ev.data || {};
    const { id, type, payload } = msg;
    try {
      if (type === 'reset-lang') {
        resetDetectedLanguage();
        sendMsg({ id, type: 'result', payload: { ok: true } });
        return;
      }
      if (type === 'warmup') {
        await getWhisperPipeline(payload?.modelSize || 'base');
        sendMsg({ id, type: 'result', payload: { ready: true } });
        return;
      }
      if (type === 'transcribe') {
        const result = await handleTranscribe(payload || {});
        sendMsg({ id, type: 'result', payload: result });
        return;
      }
    } catch (err) {
      sendMsg({ id, type: 'error', error: err?.message || String(err) });
    }
  });
}
