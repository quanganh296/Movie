import type {
  AppSettings,
  CharacterProfile,
  DialogueLine,
  TranslationStyle,
} from '../types';
import { blobToBase64 } from './audioWavEncoder';

export const SUPPORTED_LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'en', label: 'English (Tiếng Anh)' },
  { code: 'ja', label: '日本語 (Tiếng Nhật)' },
  { code: 'ko', label: '한국어 (Tiếng Hàn)' },
  { code: 'zh-CN', label: '中文 (Tiếng Trung)' },
  { code: 'fr', label: 'Français (Tiếng Pháp)' },
  { code: 'es', label: 'Español (Tiếng Tây Ban Nha)' },
  { code: 'th', label: 'ไทย (Tiếng Thái)' },
  { code: 'de', label: 'Deutsch (Tiếng Đức)' },
  { code: 'ru', label: 'Русский (Tiếng Nga)' },
];

export const LIVE_CAPTION_LANGUAGES = [
  { code: 'auto', label: '✨ Tự động tìm ngôn ngữ' },
  { code: 'ja-JP', label: '日本語 (Tiếng Nhật)' },
  { code: 'zh-CN', label: '中文 (Tiếng Trung)' },
  { code: 'ko-KR', label: '한국어 (Tiếng Hàn)' },
  { code: 'en-US', label: 'English (Tiếng Anh)' },
  { code: 'th-TH', label: 'ไทย (Tiếng Thái)' },
  { code: 'fr-FR', label: 'Français (Tiếng Pháp)' },
  { code: 'es-ES', label: 'Español (Tây Ban Nha)' },
  { code: 'de-DE', label: 'Deutsch (Tiếng Đức)' },
  { code: 'ru-RU', label: 'Русский (Tiếng Nga)' },
  { code: 'vi-VN', label: 'Tiếng Việt' },
];

export function detectLanguageFromText(text: string, hint = 'auto'): string {
  if (hint && hint !== 'auto') {
    const lower = hint.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    return lower.split(/[-_]/)[0];
  }
  const s = String(text || '');
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(s)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh-CN';
  if (/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(s)) {
    return 'vi';
  }
  return 'auto';
}

export function getLanguageShortLabel(code?: string): string {
  if (!code || code === 'auto') return 'Tự động';
  const low = code.toLowerCase();
  if (low.startsWith('ja')) return 'Nhật (JA)';
  if (low.startsWith('zh')) return 'Trung (ZH)';
  if (low.startsWith('ko')) return 'Hàn (KO)';
  if (low.startsWith('en')) return 'Anh (EN)';
  if (low.startsWith('th')) return 'Thái (TH)';
  if (low.startsWith('fr')) return 'Pháp (FR)';
  if (low.startsWith('es')) return 'TBN (ES)';
  if (low.startsWith('de')) return 'Đức (DE)';
  if (low.startsWith('ru')) return 'Nga (RU)';
  if (low.startsWith('vi')) return 'Việt (VI)';
  return code.toUpperCase();
}

export const TRANSLATION_STYLES: {
  id: TranslationStyle;
  label: string;
  short: string;
  promptRule: string;
}[] = [
  {
    id: 'natural-cinema',
    label: 'Điện ảnh tự nhiên (Khuyên dùng)',
    short: 'Điện ảnh chuẩn',
    promptRule:
      'Dịch phụ đề điện ảnh chuẩn rạp chiếu phim: tự nhiên, súc tích, giàu cảm xúc, giữ đúng sắc thái nhân vật, chuyển đổi thành ngữ/từ lóng sang cách nói tiếng Việt đời thực thay vì dịch từng từ.',
  },
  {
    id: 'anime',
    label: 'Anime / Hoạt hình Nhật-Hàn',
    short: 'Anime',
    promptRule:
      'Dịch theo văn phong phụ đề Anime/Manga chuyên nghiệp: tự nhiên, giàu nhịp điệu, chọn ngôi xưng hô (tớ-cậu, anh-em, tao-mày, tiền bối-hậu bối, đại ca...) sát mối quan hệ và cảm xúc cảnh phim.',
  },
  {
    id: 'historical',
    label: 'Cổ trang / Kiếm hiệp / Sử thi',
    short: 'Cổ trang',
    promptRule:
      'Dịch theo văn phong cổ trang / sử thi trang trọng: dùng xưng hô phù hợp (ta-ngươi, tại hạ-các hạ, thần-bệ hạ, huynh-đệ, sư phụ...) và từ Hán-Việt mượt mà, giàu khí chất.',
  },
  {
    id: 'casual',
    label: 'Đời thường / Hài hước / Show',
    short: 'Đời thường',
    promptRule:
      'Dịch tự nhiên, trẻ trung, bắt nhịp hài hước như giao tiếp đời thường của người Việt, không cứng nhắc sách vở.',
  },
  {
    id: 'literal-study',
    label: 'Học ngoại ngữ (Sát nghĩa + Ghi chú)',
    short: 'Học ngoại ngữ',
    promptRule:
      'Dịch chính xác sát cấu trúc nghĩa gốc để người xem học ngoại ngữ, đồng thời vẫn dễ hiểu bằng tiếng Việt. Bắt buộc thêm ghi chú ngắn về từ lóng/thành ngữ/ngữ pháp đặc biệt nếu có.',
  },
];

export interface ContextualTranslationContext {
  movieTitle?: string;
  detectedSourceLang?: string;
  recentHistory?: Array<{
    speaker?: string;
    originalText: string;
    translatedText?: string;
  }>;
  characters?: CharacterProfile[];
  glossary?: string;
}

export interface ContextualTranslationResult {
  translatedText: string;
  speaker?: string;
  note?: string;
  detectedLang?: string;
  engineUsed: string;
}

export interface RefinedTranslationResult {
  best: string;
  literal: string;
  alternatives: string[];
  explanation: string;
}

export interface AudioTranscribeTranslateResult {
  originalText: string;
  translatedText: string;
  detectedLang?: string;
  speaker?: string;
  note?: string;
  engineUsed: string;
}

// Fast in-memory cache for free engine to avoid redundant API hits on repeated live captions
const freeCache = new Map<string, string>();

// Native Android HTTP bridge (100% CORS-free multi-pool Google/MyMemory translator inside APK)
let androidTranslateSeq = 0;
let androidTranslateListenerAttached = false;
const androidTranslatePending = new Map<
  string,
  { resolve: (text: string) => void; reject: (err: Error) => void; timer: number }
>();

function translateViaAndroidNative(
  text: string,
  sourceLang: string,
  targetLang: string,
  prevContextLine?: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!window.AndroidTranslate?.isAvailable?.()) {
      reject(new Error('AndroidTranslate unavailable'));
      return;
    }

    if (!androidTranslateListenerAttached) {
      androidTranslateListenerAttached = true;
      window.addEventListener('cineflow-android-translate', (ev: Event) => {
        const detail = (
          ev as CustomEvent<{
            id?: string;
            translatedText?: string;
            error?: string;
          }>
        ).detail;
        if (!detail?.id) return;
        const entry = androidTranslatePending.get(detail.id);
        if (!entry) return;
        androidTranslatePending.delete(detail.id);
        window.clearTimeout(entry.timer);
        if (detail.error || !detail.translatedText) {
          entry.reject(new Error(detail.error || 'Android native translate empty'));
        } else {
          entry.resolve(detail.translatedText);
        }
      });
    }

    const reqId = `at_${++androidTranslateSeq}_${Date.now()}`;
    const timer = window.setTimeout(() => {
      const entry = androidTranslatePending.get(reqId);
      if (entry) {
        androidTranslatePending.delete(reqId);
        entry.reject(new Error('Android native translate timeout'));
      }
    }, 6000);

    androidTranslatePending.set(reqId, { resolve, reject, timer });
    try {
      window.AndroidTranslate.translate(
        reqId,
        text,
        sourceLang,
        targetLang,
        prevContextLine || ''
      );
    } catch (err: any) {
      androidTranslatePending.delete(reqId);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function getLangName(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label || code;
}

function getStyleRule(style?: TranslationStyle): string {
  return (
    TRANSLATION_STYLES.find((s) => s.id === style)?.promptRule ||
    TRANSLATION_STYLES[0].promptRule
  );
}

function formatContextPrompt(
  ctx: ContextualTranslationContext | undefined,
  settings: AppSettings
): string {
  const sections: string[] = [];

  if (ctx?.movieTitle?.trim()) {
    sections.push(`Tên phim / video đang xem: "${ctx.movieTitle.trim()}"`);
  }

  const charRules = (ctx?.characters || [])
    .filter((c) => c.role || c.pronounRule)
    .map((c) => `- ${c.name}${c.role ? ` (${c.role})` : ''}: ${c.pronounRule || 'Dịch tự nhiên'}`)
    .join('\n');

  if (charRules) {
    sections.push(`Hồ sơ nhân vật & quy tắc xưng hô:\n${charRules}`);
  }

  const glossary = (ctx?.glossary ?? settings.movieGlossary ?? '').trim();
  if (glossary) {
    sections.push(`Ghi chú ngữ cảnh / Bảng thuật ngữ & xưng hô riêng:\n${glossary}`);
  }

  const history = (ctx?.recentHistory || []).slice(-6);
  if (history.length > 0) {
    const histLines = history
      .map(
        (h, i) =>
          `${i + 1}. ${h.speaker ? `[${h.speaker}] ` : ''}${h.originalText}${
            h.translatedText ? `  =>  ${h.translatedText}` : ''
          }`
      )
      .join('\n');
    sections.push(
      `Các câu thoại ngay trước đó (hãy giữ nhất quán mạch truyện và ngôi xưng hô):\n${histLines}`
    );
  }

  return sections.join('\n\n');
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting first JSON object in case model wrapped it in prose
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(raw.slice(first, last + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export async function translateViaFreeEngines(
  text: string,
  sourceLang: string,
  targetLang: string,
  prevContextLine?: string
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';

  const effectiveSource = detectLanguageFromText(trimmed, sourceLang);
  const effectiveTarget = targetLang || 'vi';

  // Skip translation if text is already in target language (e.g., Vietnamese -> Vietnamese)
  if (
    effectiveSource !== 'auto' &&
    effectiveSource.split('-')[0].toLowerCase() === effectiveTarget.split('-')[0].toLowerCase()
  ) {
    return trimmed;
  }

  const cacheKey = `${effectiveSource}|${effectiveTarget}|${trimmed}`;
  const cached = freeCache.get(cacheKey);
  if (cached) return cached;

  const remember = (val: string) => {
    freeCache.set(cacheKey, val);
    if (freeCache.size > 600) {
      const oldest = freeCache.keys().next().value;
      if (oldest) freeCache.delete(oldest);
    }
    return val;
  };

  // 1. Electron Desktop native IPC (multi-pool Google dict-chrome-ex + GTX + context line + MyMemory)
  if (window.electronAPI?.translate) {
    try {
      const res = await window.electronAPI.translate({
        text: trimmed,
        sourceLang: effectiveSource,
        targetLang: effectiveTarget,
        prevContextLine,
      });
      if (res?.translatedText) return remember(res.translatedText);
    } catch {
      // fall through
    }
  }

  // 1.5. Android APK native Java HTTP bridge (100% CORS-free multi-pool Google + GTX + MyMemory!)
  if (window.AndroidTranslate?.isAvailable?.()) {
    try {
      const nativeOut = await translateViaAndroidNative(
        trimmed,
        effectiveSource,
        effectiveTarget,
        prevContextLine
      );
      if (nativeOut) return remember(nativeOut);
    } catch {
      // fall through
    }
  }

  // 2. Local Vite / LAN Server proxy (zero CORS on Desktop browser & Phone on Wi-Fi)
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: trimmed,
        sourceLang: effectiveSource,
        targetLang: effectiveTarget,
        prevContextLine,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.translatedText) return remember(data.translatedText);
    }
  } catch {
    // fall through
  }

  // 3. Direct Google dict-chrome-ex (works in Capacitor Android WebView & resists GTX 429)
  for (const base of [
    'https://clients5.google.com/translate_a/t',
    'https://translate.googleapis.com/translate_a/t',
  ]) {
    try {
      const params = new URLSearchParams({
        client: 'dict-chrome-ex',
        sl: effectiveSource,
        tl: effectiveTarget,
        q: trimmed,
      });
      const res = await fetch(`${base}?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const candidate = Array.isArray(data)
          ? typeof data[0] === 'string'
            ? data[0]
            : Array.isArray(data[0]) && typeof data[0][0] === 'string'
              ? data[0][0]
              : ''
          : '';
        if (candidate.trim()) return remember(candidate.trim());
      }
    } catch {
      // try next
    }
  }

  // 4. Direct Google Translate GTX
  try {
    const params = new URLSearchParams({
      client: 'gtx',
      sl: effectiveSource,
      tl: effectiveTarget,
      dt: 't',
      q: trimmed,
    });
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?${params.toString()}`
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0]
          .map((seg: unknown) => (Array.isArray(seg) ? seg[0] : ''))
          .join('');
        if (joined) return remember(joined);
      }
    }
  } catch {
    // fall through
  }

  // 5. Universal CORS-enabled MyMemory API with PROPER script-detected language (fixes CJK en|vi bug!)
  const myMemSource = effectiveSource === 'auto' ? 'en' : effectiveSource;
  const myMemUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    trimmed
  )}&langpair=${encodeURIComponent(`${myMemSource}|${effectiveTarget}`)}`;
  const res = await fetch(myMemUrl);
  if (!res.ok) {
    throw new Error('Không thể kết nối dịch vụ dịch tự động. Hãy kiểm tra kết nối mạng.');
  }
  const data = await res.json();
  const translated = data?.responseData?.translatedText;
  if (!translated) {
    throw new Error('Dịch vụ dịch không trả về kết quả.');
  }
  return remember(translated);
}

async function callGeminiJson<T>(
  parts: Array<Record<string, unknown>>,
  settings: AppSettings,
  fallback: T
): Promise<T> {
  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) throw new Error('Chưa nhập Gemini API Key trong Cài đặt.');

  const model = settings.geminiModel || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const rawOutput: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return safeParseJson<T>(rawOutput, fallback);
}

async function callOpenAIJson<T>(
  systemPrompt: string,
  userPrompt: string,
  settings: AppSettings,
  fallback: T
): Promise<T> {
  const apiKey = settings.openaiApiKey.trim();
  if (!apiKey) throw new Error('Chưa nhập OpenAI / Compatible API Key trong Cài đặt.');

  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: settings.openaiModel || 'gpt-4o-mini',
      temperature: 0.25,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI API lỗi (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const content: string = data?.choices?.[0]?.message?.content || '';
  return safeParseJson<T>(content, fallback);
}

/**
 * Context-aware single dialogue translation ("Dịch lời thoại chuẩn nhất")
 * Uses rolling conversation history, movie title, character pronouns, and cinema style!
 */
export async function translateContextualDialogue(
  text: string,
  settings: AppSettings,
  ctx?: ContextualTranslationContext,
  speakerHint?: string
): Promise<ContextualTranslationResult> {
  const cleaned = text.trim();
  if (!cleaned) {
    return { translatedText: '', engineUsed: 'none' };
  }

  const useGemini = settings.translationEngine === 'gemini' && Boolean(settings.geminiApiKey.trim());
  const useOpenAI = settings.translationEngine === 'openai' && Boolean(settings.openaiApiKey.trim());

  const contextBlock = formatContextPrompt(ctx, settings);
  const styleRule = getStyleRule(settings.translationStyle);
  const targetName = getLangName(settings.targetLang);

  if (useGemini || useOpenAI) {
    const systemInstruction = `Bạn là chuyên gia biên dịch phụ đề phim điện ảnh hàng đầu sang ${targetName}.
Phong cách dịch: ${styleRule}
Quy tắc vàng:
- Hiểu sâu ngữ cảnh phim, mạch hội thoại trước đó, cảm xúc và ẩn ý của nhân vật.
- Chọn ngôi xưng hô tiếng Việt tự nhiên và nhất quán (tránh dịch máy kiểu "tôi/bạn" vô cảm).
- Chuyển hóa thành ngữ, tiếng lóng, chơi chữ sang cách nói chuẩn tự nhiên.
- Nếu câu thoại có thành ngữ, tiếng lóng hoặc ẩn ý văn hóa đáng chú ý, thêm trường "note" (ngắn gọn tối đa 1 câu). Nếu câu bình thường thì để "note": "".
Chỉ trả về JSON hợp lệ: {"translatedText": "...", "note": "..."}`;

    const userContent = `${contextBlock ? `${contextBlock}\n\n` : ''}Câu thoại cần dịch${
      speakerHint ? ` (Nhân vật: ${speakerHint})` : ''
    }:\n"${cleaned}"`;

    try {
      const parsed = useGemini
        ? await callGeminiJson<{ translatedText?: string; note?: string }>(
            [{ text: `${systemInstruction}\n\n${userContent}` }],
            settings,
            {}
          )
        : await callOpenAIJson<{ translatedText?: string; note?: string }>(
            systemInstruction,
            userContent,
            settings,
            {}
          );

      if (parsed?.translatedText?.trim()) {
        return {
          translatedText: parsed.translatedText.trim(),
          note: parsed.note?.trim() || undefined,
          speaker: speakerHint,
          engineUsed: useGemini ? `Gemini (${settings.geminiModel})` : `AI (${settings.openaiModel})`,
        };
      }
    } catch {
      // Fall back gracefully to free engine so user never loses subtitles mid-movie!
    }
  }

  const effectiveSource = detectLanguageFromText(
    cleaned,
    ctx?.detectedSourceLang || settings.sourceLang
  );
  const lastHistoryLine =
    ctx?.recentHistory && ctx.recentHistory.length > 0
      ? ctx.recentHistory[ctx.recentHistory.length - 1]?.originalText
      : undefined;

  const translated = await translateViaFreeEngines(
    cleaned,
    effectiveSource,
    settings.targetLang,
    lastHistoryLine
  );
  return {
    translatedText: translated,
    speaker: speakerHint,
    detectedLang: effectiveSource,
    engineUsed: 'Dịch tự động miễn phí',
  };
}

/**
 * Deep Refine / Explain a specific dialogue line with alternatives & idiom explanation
 */
export async function refineDialogueTranslation(
  originalText: string,
  currentTranslation: string | undefined,
  settings: AppSettings,
  ctx?: ContextualTranslationContext
): Promise<RefinedTranslationResult> {
  const useGemini = Boolean(settings.geminiApiKey.trim());
  const useOpenAI = Boolean(settings.openaiApiKey.trim());
  const targetName = getLangName(settings.targetLang);
  const contextBlock = formatContextPrompt(ctx, settings);

  if (useGemini || useOpenAI) {
    const prompt = `Bạn là biên dịch viên phim chuyên nghiệp sang ${targetName}.
Phân tích sâu và đưa ra bản dịch CHUẨN NHẤT cho câu thoại phim sau.
${contextBlock ? `\n${contextBlock}\n` : ''}
Câu gốc: "${originalText}"
${currentTranslation ? `Bản dịch hiện tại: "${currentTranslation}"` : ''}

Trả về JSON hợp lệ với đúng cấu trúc:
{
  "best": "Bản dịch tự nhiên, chuẩn điện ảnh nhất",
  "literal": "Nghĩa sát từng từ / cấu trúc gốc",
  "alternatives": ["Cách dịch khác 1 (gọn/đời thường)", "Cách dịch khác 2 (sắc thái khác)"],
  "explanation": "Giải thích ngắn gọn sắc thái, thành ngữ, từ lóng hoặc lý do chọn ngôi xưng hô"
}`;

    const parsed =
      (settings.translationEngine === 'openai' && useOpenAI) || !useGemini
        ? await callOpenAIJson<Partial<RefinedTranslationResult>>(
            'Bạn là biên dịch viên phụ đề phim chuyên nghiệp. Chỉ trả về JSON.',
            prompt,
            settings,
            {}
          )
        : await callGeminiJson<Partial<RefinedTranslationResult>>(
            [{ text: prompt }],
            settings,
            {}
          );

    if (parsed?.best) {
      return {
        best: parsed.best,
        literal: parsed.literal || currentTranslation || originalText,
        alternatives: Array.isArray(parsed.alternatives) ? parsed.alternatives.slice(0, 3) : [],
        explanation: parsed.explanation || 'Đã tối ưu tự nhiên theo ngữ cảnh phim.',
      };
    }
  }

  // Free fallback when using "Dịch tự động miễn phí" (no API key needed)
  const fresh = await translateViaFreeEngines(originalText, settings.sourceLang, settings.targetLang);
  let altTranslation = '';
  try {
    const myMemSource = settings.sourceLang === 'auto' ? 'en' : settings.sourceLang;
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(originalText)}&langpair=${encodeURIComponent(
        `${myMemSource}|${settings.targetLang}`
      )}`
    );
    if (res.ok) {
      const data = await res.json();
      const candidate = String(data?.responseData?.translatedText || '').trim();
      if (candidate && candidate.toLowerCase() !== fresh.toLowerCase()) {
        altTranslation = candidate;
      }
    }
  } catch {
    // ignore secondary engine error
  }
  return {
    best: fresh,
    literal: altTranslation || currentTranslation || fresh,
    alternatives: altTranslation ? [altTranslation] : [],
    explanation:
      'Đang sử dụng bộ dịch tự động miễn phí (không cần API Key). Bạn có thể chọn bản dịch phù hợp nhất ở trên để áp dụng ngay.',
  };
}

/**
 * 100% Free Local Offline Whisper Speech-to-Text + Translation (PC Desktop Electron)
 * Works with ZERO API Key!
 */
export async function transcribeAndTranslateLocalPcm(
  samples16k: Float32Array,
  settings: AppSettings,
  ctx?: ContextualTranslationContext
): Promise<AudioTranscribeTranslateResult | null> {
  if (!window.electronAPI?.transcribeLocalAudio) {
    throw new Error('Nhận diện giọng nói cục bộ chỉ hỗ trợ trên bản PC Desktop.');
  }

  const stt = await window.electronAPI.transcribeLocalAudio({
    samples: samples16k,
    language: settings.liveCaptionLang || 'auto',
    modelSize: settings.localWhisperModel || 'base',
  });

  const originalText = String(stt?.text || '').trim();
  if (!originalText) return null;

  const detectedLang = detectLanguageFromText(
    originalText,
    stt?.detectedLang || (settings.liveCaptionLang !== 'auto' ? settings.liveCaptionLang : 'auto')
  );

  const translated = await translateContextualDialogue(originalText, settings, {
    ...ctx,
    detectedSourceLang: detectedLang,
  });
  return {
    originalText,
    translatedText: translated.translatedText,
    detectedLang,
    note: translated.note,
    engineUsed: `Whisper Miễn Phí (Cục bộ) + ${translated.engineUsed}`,
  };
}

/**
 * Direct Movie Audio Chunk -> Accurate Original Transcription + Contextual Translation!
 * - Mode 1: Gemini Multimodal Audio (single fast call: raw WAV audio -> original + Vietnamese + tone/note!)
 * - Mode 2: Whisper API (Groq Whisper / OpenAI Whisper / Local Whisper) -> Contextual Translation
 */
export async function transcribeAndTranslateAudio(
  wavBlob: Blob,
  settings: AppSettings,
  ctx?: ContextualTranslationContext
): Promise<AudioTranscribeTranslateResult | null> {
  const prefer = settings.audioCaptureEngine || 'auto';
  const hasGemini = Boolean(settings.geminiApiKey.trim());
  const hasWhisper = Boolean(
    settings.whisperApiUrl.trim() &&
      (settings.whisperApiKey.trim() ||
        settings.openaiApiKey.trim() ||
        /localhost|127\.0\.0\.1/i.test(settings.whisperApiUrl))
  );

  const shouldUseGeminiAudio =
    (prefer === 'gemini-audio' && hasGemini) || (prefer === 'auto' && hasGemini);

  const targetName = getLangName(settings.targetLang);
  const styleRule = getStyleRule(settings.translationStyle);
  const contextBlock = formatContextPrompt(ctx, settings);

  // 1. Gemini Multimodal Audio: 1-shot listen + transcribe + context-aware cinema translation!
  if (shouldUseGeminiAudio) {
    const base64Audio = await blobToBase64(wavBlob);
    const langHint = settings.liveCaptionLang || 'en-US';
    const prompt = `Nghe đoạn âm thanh ngắn trích trực tiếp từ phim đang chiếu (ngôn ngữ dự kiến: ${langHint}).
1. Chép chính xác lời thoại nhân vật nói trong đoạn âm thanh này (bỏ qua nhạc nền, tiếng ồn, tiếng thở; nếu chỉ có nhạc/tiếng động không có lời thoại rõ ràng hãy trả về originalText rỗng "").
2. Dịch lời thoại đó sang ${targetName} thật chuẩn xác theo ngữ cảnh phim.
Phong cách dịch: ${styleRule}
${contextBlock ? `\n${contextBlock}\n` : ''}
Chỉ trả về JSON hợp lệ:
{"originalText": "...", "translatedText": "...", "speaker": "", "note": ""}`;

    const res = await callGeminiJson<{
      originalText?: string;
      translatedText?: string;
      speaker?: string;
      note?: string;
    }>(
      [
        {
          inlineData: {
            mimeType: 'audio/wav',
            data: base64Audio,
          },
        },
        { text: prompt },
      ],
      settings,
      {}
    );

    const originalText = (res?.originalText || '').trim();
    if (!originalText) return null;

    let translatedText = (res?.translatedText || '').trim();
    if (!translatedText) {
      translatedText = await translateViaFreeEngines(
        originalText,
        settings.sourceLang,
        settings.targetLang
      );
    }

    return {
      originalText,
      translatedText,
      speaker: res?.speaker?.trim() || undefined,
      note: res?.note?.trim() || undefined,
      engineUsed: `Gemini Audio (${settings.geminiModel})`,
    };
  }

  // 2. Whisper-compatible STT API (Groq Whisper / OpenAI Whisper / Local Faster-Whisper)
  if (hasWhisper) {
    const apiUrl = settings.whisperApiUrl.trim();
    const apiKey = settings.whisperApiKey.trim() || settings.openaiApiKey.trim();
    const form = new FormData();
    form.append('file', wavBlob, 'movie-chunk.wav');
    form.append('model', settings.whisperModel || 'whisper-large-v3-turbo');
    const langShort = (settings.liveCaptionLang || '').split('-')[0];
    if (langShort && langShort !== 'auto') {
      form.append('language', langShort);
    }
    form.append('response_format', 'json');

    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const sttRes = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: form,
    });

    if (!sttRes.ok) {
      const errTxt = await sttRes.text().catch(() => '');
      throw new Error(`Whisper STT lỗi (${sttRes.status}): ${errTxt.slice(0, 150)}`);
    }

    const sttData = await sttRes.json();
    const originalText = String(sttData?.text || '').trim();
    if (!originalText) return null;

    // Filter common Whisper silence hallucinations
    if (/^(thank you\.?|thanks for watching\.?|subtitles by|you)$/i.test(originalText)) {
      return null;
    }

    const translated = await translateContextualDialogue(originalText, settings, ctx);
    return {
      originalText,
      translatedText: translated.translatedText,
      note: translated.note,
      engineUsed: `Whisper + ${translated.engineUsed}`,
    };
  }

  throw new Error(
    'Không tìm thấy bộ nhận diện giọng nói khả dụng. Hãy chọn chế độ Miễn phí (Whisper cục bộ trên PC) trong Cài đặt.'
  );
}

/**
 * Optional Gemini Vision 1-shot Screen Subtitle OCR + Cinema Translation
 * (Used only when user configured Gemini API key & Gemini translation engine)
 */
export async function ocrAndTranslateImageWithGemini(
  jpegBase64: string,
  settings: AppSettings,
  ctx?: ContextualTranslationContext
): Promise<AudioTranscribeTranslateResult | null> {
  if (!settings.geminiApiKey.trim()) return null;

  const targetName = getLangName(settings.targetLang);
  const styleRule = getStyleRule(settings.translationStyle);
  const contextBlock = formatContextPrompt(ctx, settings);
  const langHint = settings.liveCaptionLang || 'auto';

  const prompt = `Đây là ảnh cắt vùng phụ đề từ màn hình phim đang chiếu (ngôn ngữ gợi ý: ${langHint}).
1. Đọc CHÍNH XÁC toàn bộ dòng chữ phụ đề lời thoại xuất hiện trong ảnh (bỏ qua logo góc màn hình, watermark, nút điều khiển; nếu trong ảnh KHÔNG có chữ phụ đề rõ ràng hãy trả về originalText rỗng "").
2. Dịch câu phụ đề đó sang ${targetName} tự nhiên, chuẩn điện ảnh nhất.
Phong cách dịch: ${styleRule}
${contextBlock ? `\n${contextBlock}\n` : ''}
Chỉ trả về JSON hợp lệ:
{"originalText": "...", "translatedText": "...", "detectedLang": "ja|zh-CN|ko|en|vi|...", "note": ""}`;

  const res = await callGeminiJson<{
    originalText?: string;
    translatedText?: string;
    detectedLang?: string;
    note?: string;
  }>(
    [
      {
        inlineData: {
          mimeType: 'image/jpeg',
          data: jpegBase64,
        },
      },
      { text: prompt },
    ],
    settings,
    {}
  );

  const originalText = String(res?.originalText || '').trim();
  if (!originalText) return null;

  let translatedText = String(res?.translatedText || '').trim();
  const detectedLang = detectLanguageFromText(originalText, res?.detectedLang || 'auto');

  if (!translatedText) {
    translatedText = await translateViaFreeEngines(
      originalText,
      detectedLang,
      settings.targetLang
    );
  }

  return {
    originalText,
    translatedText,
    detectedLang,
    note: res?.note?.trim() || undefined,
    engineUsed: `Gemini Vision OCR (${settings.geminiModel})`,
  };
}

async function translateBatchViaGemini(
  batch: DialogueLine[],
  characters: CharacterProfile[],
  settings: AppSettings,
  movieTitle?: string,
  prevContext?: DialogueLine[]
): Promise<Record<string, { translatedText: string; note?: string }>> {
  const contextBlock = formatContextPrompt(
    {
      movieTitle,
      characters,
      recentHistory: (prevContext || []).slice(-4).map((l) => ({
        speaker: l.speaker,
        originalText: l.originalText,
        translatedText: l.translatedText,
      })),
    },
    settings
  );

  const payloadLines = batch.map((l) => ({
    id: l.id,
    speaker: l.speaker || 'Unknown',
    text: l.originalText,
  }));

  const prompt = `Bạn là biên dịch viên phụ đề phim chuyên nghiệp sang ${getLangName(
    settings.targetLang
  )}.
Phong cách dịch: ${getStyleRule(settings.translationStyle)}
${contextBlock ? `\n${contextBlock}\n` : ''}
Dịch toàn bộ các câu thoại sau liền mạch theo đúng ngữ cảnh, cảm xúc và ngôi xưng hô nhất quán.
Chỉ trả về JSON hợp lệ dạng object: {"<id>": {"t": "<bản dịch chuẩn>", "n": "<ghi chú thành ngữ nếu có, không thì bỏ trống>"}}.

Danh sách lời thoại:
${JSON.stringify(payloadLines, null, 2)}`;

  const raw = await callGeminiJson<Record<string, unknown>>([{ text: prompt }], settings, {});
  const out: Record<string, { translatedText: string; note?: string }> = {};
  for (const [id, val] of Object.entries(raw || {})) {
    if (typeof val === 'string') {
      out[id] = { translatedText: val };
    } else if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const t = String(obj.t ?? obj.translatedText ?? '').trim();
      const n = String(obj.n ?? obj.note ?? '').trim();
      if (t) out[id] = { translatedText: t, note: n || undefined };
    }
  }
  return out;
}

async function translateBatchViaOpenAI(
  batch: DialogueLine[],
  characters: CharacterProfile[],
  settings: AppSettings,
  movieTitle?: string,
  prevContext?: DialogueLine[]
): Promise<Record<string, { translatedText: string; note?: string }>> {
  const contextBlock = formatContextPrompt(
    {
      movieTitle,
      characters,
      recentHistory: (prevContext || []).slice(-4).map((l) => ({
        speaker: l.speaker,
        originalText: l.originalText,
        translatedText: l.translatedText,
      })),
    },
    settings
  );

  const payloadLines = batch.map((l) => ({
    id: l.id,
    speaker: l.speaker || 'Unknown',
    text: l.originalText,
  }));

  const systemPrompt = `Bạn là biên dịch viên phụ đề phim chuyên nghiệp sang ${getLangName(
    settings.targetLang
  )}.
Phong cách dịch: ${getStyleRule(settings.translationStyle)}
${contextBlock ? `\n${contextBlock}\n` : ''}
Trả về JSON object dạng {"<id>": {"t": "<bản dịch chuẩn>", "n": "<ghi chú thành ngữ nếu có>"}}.`;

  const raw = await callOpenAIJson<Record<string, unknown>>(
    systemPrompt,
    JSON.stringify(payloadLines),
    settings,
    {}
  );

  const out: Record<string, { translatedText: string; note?: string }> = {};
  for (const [id, val] of Object.entries(raw || {})) {
    if (typeof val === 'string') {
      out[id] = { translatedText: val };
    } else if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const t = String(obj.t ?? obj.translatedText ?? '').trim();
      const n = String(obj.n ?? obj.note ?? '').trim();
      if (t) out[id] = { translatedText: t, note: n || undefined };
    }
  }
  return out;
}

export async function translateSingleDialogue(
  line: DialogueLine,
  characters: CharacterProfile[],
  settings: AppSettings,
  extraContext?: { movieTitle?: string; recentHistory?: DialogueLine[] }
): Promise<string> {
  const res = await translateContextualDialogue(
    line.originalText,
    settings,
    {
      movieTitle: extraContext?.movieTitle,
      characters,
      recentHistory: extraContext?.recentHistory,
    },
    line.speaker
  );
  return res.translatedText;
}

export async function translateAllDialogues(
  dialogues: DialogueLine[],
  characters: CharacterProfile[],
  settings: AppSettings,
  onProgress?: (completed: number, total: number, updatedMap: Record<string, string>) => void,
  onlyUntranslated = false,
  movieTitle?: string
): Promise<Record<string, string>> {
  const targets = onlyUntranslated
    ? dialogues.filter((d) => !d.translatedText?.trim())
    : dialogues;

  const total = targets.length;
  const resultMap: Record<string, string> = {};
  if (total === 0) return resultMap;

  const useGemini = settings.translationEngine === 'gemini' && Boolean(settings.geminiApiKey.trim());
  const useOpenAI = settings.translationEngine === 'openai' && Boolean(settings.openaiApiKey.trim());

  if (useGemini || useOpenAI) {
    const batchSize = 20;
    let completed = 0;
    let rollingTranslated: DialogueLine[] = [];

    for (let i = 0; i < targets.length; i += batchSize) {
      const batch = targets.slice(i, i + batchSize);
      const batchMap = useGemini
        ? await translateBatchViaGemini(batch, characters, settings, movieTitle, rollingTranslated)
        : await translateBatchViaOpenAI(batch, characters, settings, movieTitle, rollingTranslated);

      for (const line of batch) {
        if (batchMap[line.id]?.translatedText) {
          resultMap[line.id] = batchMap[line.id].translatedText;
          rollingTranslated.push({
            ...line,
            translatedText: batchMap[line.id].translatedText,
          });
        }
      }
      if (rollingTranslated.length > 8) {
        rollingTranslated = rollingTranslated.slice(-6);
      }

      completed += batch.length;
      onProgress?.(completed, total, { ...resultMap });
    }
    return resultMap;
  }

  // Free engine: fast concurrent chunks of 5 lines
  const concurrency = 5;
  let completed = 0;
  for (let i = 0; i < targets.length; i += concurrency) {
    const chunk = targets.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (line) => {
        try {
          const translated = await translateViaFreeEngines(
            line.originalText,
            settings.sourceLang,
            settings.targetLang
          );
          resultMap[line.id] = translated;
        } catch {
          resultMap[line.id] = line.translatedText || '';
        }
      })
    );
    completed += chunk.length;
    onProgress?.(completed, total, { ...resultMap });
  }

  return resultMap;
}
