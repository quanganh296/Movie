/**
 * CineFlow Dedicated Mobile / Browser Whisper Web Worker (100% Free, Zero API Key)
 * - Runs ONNX Runtime Web (WASM SIMD) completely off the main thread -> UI & video stay 60fps smooth!
 * - True 99-language auto-detection + sticky voter + <|nocaptions|> & anime Katakana SFX filtering.
 * - Full-precision fp32 audio encoder + q8 decoder for high Japanese/Chinese/Korean/English accuracy.
 * - Explicit Tensor.dispose() on EVERY chunk -> flat RAM, ZERO memory leaks on Android WebView!
 */

const MODEL_MAP: Record<string, string> = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
};

const LANG_TO_WHISPER_CODE: Record<string, string> = {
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

const WHISPER_TO_TRANSLATOR_LANG: Record<string, string> = {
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

let cachedModelId: string | null = null;
let cachedPipeline: any = null;
let cachedPipelinePromise: Promise<any> | null = null;
let cachedTransformersMod: any = null;
let inferenceChain: Promise<unknown> = Promise.resolve();

let stickyVotes: string[] = [];
let stickyLang: string | null = null;
let chunksSinceRedetect = 0;

function safeDispose(obj: any, seen = new WeakSet<object>()) {
  if (!obj || typeof obj !== 'object') return;
  if (seen.has(obj)) return;
  seen.add(obj);

  if (typeof obj.dispose === 'function') {
    try {
      obj.dispose();
    } catch {
      // ignore
    }
    return;
  }
  if (obj.ort_tensor && typeof obj.ort_tensor.dispose === 'function') {
    try {
      obj.ort_tensor.dispose();
    } catch {
      // ignore
    }
    return;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      safeDispose(obj[i], seen);
    }
    return;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      safeDispose(val, seen);
    }
  }
}

function resetDetectedLanguage() {
  stickyVotes = [];
  stickyLang = null;
  chunksSinceRedetect = 0;
}

function normalizeRequestedWhisperCode(code?: string): string | null {
  if (!code || code === 'auto') return null;
  const prefix = String(code).toLowerCase().split(/[-_]/)[0];
  return LANG_TO_WHISPER_CODE[prefix] || null;
}

function inferLangFromUnicodeScript(text: string): string | null {
  if (!text) return null;
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (
    /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(text)
  ) {
    return 'vi';
  }
  return null;
}

function cleanWhisperHallucinations(raw: string): string {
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
    /^(ご視聴ありがとうございました|ご視聴ありがとうございます|ありがとうございました|チャンネル登録.*|お疲れ様でした|お疲れさまでした|さて、?この動画を見てくれてありがとう.*|字幕.*|ん+|あ+|え+|う+|お+)$/,
    /^(谢谢观看|感谢观看|感谢收看|请不吝点赞.*|订阅.*|字幕由.*|谢谢大家|再见|嗯+|啊+)$/,
    /^(시청해\s*주셔서\s*감사합니다|구독.*|좋아요.*|감사합니다\.?|MBC\s*뉴스.*|KBS\s*뉴스.*|자막.*)$/,
    /^(cảm ơn các bạn đã xem.*|hãy đăng ký kênh.*|đăng ký kênh.*)$/i,
    /^[.,!?;:~…\-_'"()\[\]\s]+$/,
  ];

  for (const pat of hallucinationPatterns) {
    if (pat.test(text)) return '';
  }

  // Filter short anime sound-effect bursts (e.g. "ジュー!", "バン!", "ドーン!")
  if (/^[\u30A0-\u30FFーッっ!?！？。.\s]{1,5}$/.test(text)) {
    return '';
  }

  if (text.length >= 6 && /^(.)\1{4,}$/.test(text.replace(/\s+/g, ''))) {
    return '';
  }

  return text;
}

async function getWhisperPipeline(modelSize = 'base') {
  const modelId = MODEL_MAP[modelSize] || MODEL_MAP.base;

  if (cachedPipelinePromise && cachedModelId === modelId) {
    return cachedPipelinePromise;
  }

  if (cachedPipeline) {
    try {
      if (typeof cachedPipeline.dispose === 'function') {
        await cachedPipeline.dispose();
      }
    } catch {
      // ignore
    }
    cachedPipeline = null;
  }

  cachedModelId = modelId;
  cachedPipelinePromise = (async () => {
    const mod = await import('@huggingface/transformers');
    cachedTransformersMod = mod;
    const { pipeline, env } = mod;

    // CRITICAL for Capacitor WebView (https://localhost): never probe local /models path!
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
    if ((env.backends as any)?.onnx?.wasm) {
      // Already running inside a dedicated Web Worker: disable nested proxy & multi-thread SAB requirement
      (env.backends as any).onnx.wasm.numThreads = 1;
      (env.backends as any).onnx.wasm.proxy = false;
    }

    const fileProgress = new Map<string, number>();

    const asr = await pipeline('automatic-speech-recognition', modelId, {
      dtype: {
        encoder_model: 'fp32',
        decoder_model_merged: 'q8',
      },
      device: 'wasm',
      progress_callback: (info: any) => {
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
        self.postMessage({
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

    cachedPipeline = asr;

    self.postMessage({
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

async function runSinglePassWhisper(asr: any, float32: Float32Array, requestedLangCode: string | null) {
  const model = asr.model;
  const gc = model.generation_config;
  const tok = asr.tokenizer;
  const Tensor = cachedTransformersMod.Tensor;

  let input_features: any = null;
  let encKwargs: any = null;
  let decIds: any = null;
  let fwd: any = null;
  let outIds: any = null;

  try {
    const proc = await asr.processor(float32);
    input_features = proc.input_features;

    encKwargs = await model._prepare_encoder_decoder_kwargs_for_generation({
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

    const shouldRunDetectStep = !chosenLang && (!stickyLang || chunksSinceRedetect >= 6);

    if (shouldRunDetectStep || !requestedLangCode) {
      decIds = new Tensor('int64', BigInt64Array.from([BigInt(startId)]), [1, 1]);
      fwd = await model.forward({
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

      if (noSpeechProb > 0.55) {
        return { text: '', detectedLang: stickyLang || 'auto', confidence: 0, skipped: 'nospeech' };
      }

      if (!chosenLang) {
        const langEntries = Object.entries(gc.lang_to_id || {}) as Array<[string, number]>;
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

        if (langConfidence >= 0.45) {
          stickyVotes.push(bestLang);
          if (stickyVotes.length > 4) stickyVotes.shift();
          const counts: Record<string, number> = {};
          for (const v of stickyVotes) counts[v] = (counts[v] || 0) + 1;
          const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
          if (top && top[1] >= 2) {
            stickyLang = top[0];
            chunksSinceRedetect = 0;
          }
          chosenLang = bestLang;
        } else if (stickyLang) {
          chosenLang = stickyLang;
        } else if (langConfidence < 0.28) {
          return { text: '', detectedLang: 'auto', confidence: langConfidence, skipped: 'low-conf' };
        } else {
          chosenLang = bestLang;
        }
      }
    } else if (!chosenLang && stickyLang) {
      chosenLang = stickyLang;
      chunksSinceRedetect++;
    }

    outIds = await model.generate({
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
  } finally {
    safeDispose(outIds);
    safeDispose(fwd);
    safeDispose(decIds);
    safeDispose(encKwargs);
    safeDispose(input_features);
  }
}

function handleTranscribe(payload: {
  samples: Float32Array;
  language?: string;
  modelSize?: string;
}) {
  const job = inferenceChain.then(async () => {
    const float32 = payload.samples instanceof Float32Array
      ? payload.samples
      : new Float32Array(payload.samples || []);

    if (float32.length < 6400) {
      return { text: '', detectedLang: stickyLang || 'auto', confidence: 0 };
    }

    let peak = 0;
    for (let i = 0; i < float32.length; i++) {
      const a = Math.abs(float32[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.01) {
      return { text: '', detectedLang: stickyLang || 'auto', confidence: 0 };
    }

    let prepared = float32;
    if (peak < 0.3) {
      const gain = Math.min(4.0, 0.5 / peak);
      prepared = new Float32Array(float32.length);
      for (let i = 0; i < float32.length; i++) {
        prepared[i] = Math.max(-1, Math.min(1, float32[i] * gain));
      }
    }

    const asr = await getWhisperPipeline(payload.modelSize || 'base');
    const requestedCode = normalizeRequestedWhisperCode(payload.language);
    return runSinglePassWhisper(asr, prepared, requestedCode);
  });

  inferenceChain = job.catch(() => {});
  return job;
}

self.addEventListener('message', async (ev: MessageEvent) => {
  const { id, type, payload } = ev.data || {};
  try {
    if (type === 'reset-lang') {
      resetDetectedLanguage();
      self.postMessage({ id, type: 'result', payload: { ok: true } });
      return;
    }
    if (type === 'warmup') {
      await getWhisperPipeline(payload?.modelSize || 'base');
      self.postMessage({ id, type: 'result', payload: { ready: true } });
      return;
    }
    if (type === 'transcribe') {
      const result = await handleTranscribe(payload || {});
      self.postMessage({ id, type: 'result', payload: result });
      return;
    }
  } catch (err: any) {
    self.postMessage({ id, type: 'error', error: err?.message || String(err) });
  }
});
