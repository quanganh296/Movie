import type { LocalWhisperProgress } from '../types';

interface PendingReq {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let reqSeq = 0;
const pending = new Map<number, PendingReq>();
const progressListeners = new Set<(info: LocalWhisperProgress) => void>();

function ensureWorker(): Worker {
  if (workerInstance) return workerInstance;

  const w = new Worker(new URL('../workers/webWhisperWorker.ts', import.meta.url), {
    type: 'module',
  });

  w.addEventListener('message', (ev: MessageEvent) => {
    const msg = ev.data || {};
    if (msg.type === 'progress' && msg.payload) {
      progressListeners.forEach((cb) => {
        try {
          cb(msg.payload as LocalWhisperProgress);
        } catch {
          // ignore
        }
      });
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.type === 'error') {
      p.reject(new Error(msg.error || 'Lỗi bộ nghe AI trên điện thoại.'));
    } else {
      p.resolve(msg.payload);
    }
  });

  w.addEventListener('error', (err) => {
    workerInstance = null;
    for (const [, p] of pending.entries()) {
      p.reject(new Error(err?.message || 'Tiến trình AI nghe bị dừng đột ngột.'));
    }
    pending.clear();
  });

  workerInstance = w;
  return w;
}

function callWorker<T>(type: string, payload?: unknown, transfer?: Transferable[]): Promise<T> {
  const w = ensureWorker();
  const id = ++reqSeq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    if (transfer && transfer.length > 0) {
      w.postMessage({ id, type, payload }, transfer);
    } else {
      w.postMessage({ id, type, payload });
    }
  });
}

export function onWebWhisperProgress(cb: (info: LocalWhisperProgress) => void): () => void {
  progressListeners.add(cb);
  return () => {
    progressListeners.delete(cb);
  };
}

export function warmupWebWhisper(modelSize: 'tiny' | 'base' | 'small' = 'base'): Promise<{ ready: boolean }> {
  return callWorker<{ ready: boolean }>('warmup', { modelSize });
}

export function resetWebWhisperLang(): Promise<{ ok: boolean }> {
  if (!workerInstance) return Promise.resolve({ ok: true });
  return callWorker<{ ok: boolean }>('reset-lang');
}

export function transcribeWebWhisper(payload: {
  samples: Float32Array;
  language: string;
  modelSize: 'tiny' | 'base' | 'small';
}): Promise<{ text: string; detectedLang?: string; confidence?: number }> {
  const copy = new Float32Array(payload.samples);
  return callWorker(
    'transcribe',
    { samples: copy, language: payload.language, modelSize: payload.modelSize },
    [copy.buffer]
  );
}
