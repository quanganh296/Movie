import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function inferScriptLang(text: string, fallback = 'auto'): string {
  if (fallback && fallback !== 'auto') return fallback;
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko';
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
  return 'auto';
}

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

async function resilientTranslate(text: string, sl: string, tl: string): Promise<{ translatedText: string; detectedLang: string }> {
  for (const base of [
    'https://clients5.google.com/translate_a/t',
    'https://translate.googleapis.com/translate_a/t',
  ]) {
    try {
      const params = new URLSearchParams({ client: 'dict-chrome-ex', sl, tl, q: text });
      const res = await fetch(`${base}?${params.toString()}`, { headers: UA });
      if (!res.ok) continue;
      const data = (await res.json()) as any;
      let translated = '';
      let detected = sl;
      if (Array.isArray(data)) {
        if (typeof data[0] === 'string') translated = data[0];
        else if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
          translated = data[0][0];
          if (typeof data[0][1] === 'string') detected = data[0][1];
        }
      }
      if (translated.trim()) return { translatedText: translated.trim(), detectedLang: detected };
    } catch {
      // try next
    }
  }

  try {
    const params = new URLSearchParams({ client: 'gtx', sl, tl, dt: 't', q: text });
    const upstream = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`, { headers: UA });
    if (upstream.ok) {
      const data = (await upstream.json()) as any[];
      const translatedText = Array.isArray(data?.[0])
        ? data[0].map((seg: any) => (Array.isArray(seg) ? seg[0] : '')).join('')
        : '';
      const detectedLang = typeof data?.[2] === 'string' ? data[2] : sl;
      if (translatedText.trim()) return { translatedText: translatedText.trim(), detectedLang };
    }
  } catch {
    // fallback
  }

  const mmSource = sl === 'auto' ? 'en' : sl;
  const mmRes = await fetch(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${mmSource}|${tl}`)}`,
    { headers: UA }
  );
  if (!mmRes.ok) throw new Error(`Upstream translate error ${mmRes.status}`);
  const mmData = (await mmRes.json()) as any;
  return {
    translatedText: String(mmData?.responseData?.translatedText || text),
    detectedLang: mmSource,
  };
}

/**
 * Local dev/preview resilient multi-pool translation proxy (zero CORS on PC browser & Mobile LAN)
 */
function translateProxyPlugin(): Plugin {
  const attachMiddleware = (middlewares: { use: (path: string, handler: (req: any, res: any, next: () => void) => void) => void }) => {
    middlewares.use('/api/translate', async (req: any, res: any) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      }

      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
        const text: string = String(body.text || '').trim();
        const sl = inferScriptLang(text, body.sourceLang || 'auto');
        const tl: string = body.targetLang || 'vi';
        const prevContextLine: string = String(body.prevContextLine || '').trim();

        if (!text) {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ translatedText: '' }));
          return;
        }

        if (prevContextLine && prevContextLine.length <= 160 && text.length <= 140 && !text.includes('\n')) {
          try {
            const combined = await resilientTranslate(`${prevContextLine}\n${text}`, sl, tl);
            const parts = combined.translatedText.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
            if (parts.length >= 2) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ translatedText: parts[parts.length - 1], detectedLang: combined.detectedLang }));
              return;
            }
          } catch {
            // fallback single line
          }
        }

        const result = await resilientTranslate(text, sl, tl);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: err?.message || 'Translation proxy failed' }));
      }
    });
  };

  return {
    name: 'cineflow-translate-proxy',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), translateProxyPlugin()],
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
