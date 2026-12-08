import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Local dev/preview proxy middleware for CORS-free Google Translate GTX requests
 * Works for both Desktop browser and Mobile phones accessing over LAN Wi-Fi!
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
        const text: string = body.text || '';
        const sourceLang: string = body.sourceLang || 'auto';
        const targetLang: string = body.targetLang || 'vi';

        if (!text.trim()) {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ translatedText: '' }));
          return;
        }

        const params = new URLSearchParams({
          client: 'gtx',
          sl: sourceLang,
          tl: targetLang,
          dt: 't',
          q: text,
        });

        const upstream = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        });

        if (!upstream.ok) {
          throw new Error(`Upstream translate error ${upstream.status}`);
        }

        const data = (await upstream.json()) as any[];
        const translatedText = Array.isArray(data?.[0])
          ? data[0].map((seg: any) => (Array.isArray(seg) ? seg[0] : '')).join('')
          : text;
        const detectedLang = typeof data?.[2] === 'string' ? data[2] : sourceLang;

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ translatedText, detectedLang }));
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
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
