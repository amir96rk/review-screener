/**
 * Talks to the embedding worker and keeps a cache of finished embeddings in
 * IndexedDB (on this device only), so re-opening the same file is instant.
 */
import type { ModelSpec } from './engine/models';
import EmbedWorker from './embed.worker?worker';

let worker: Worker | null = null;
let nextId = 1;

export type EmbedProgress = (phase: 'download' | 'embed', frac: number) => void;

function run(spec: ModelSpec, texts: string[], onProgress?: EmbedProgress): Promise<{ data: Float32Array; dim: number }> {
  worker ||= new EmbedWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const w = worker!;
    const handler = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress?.(m.phase, m.frac);
      else {
        w.removeEventListener('message', handler);
        if (m.type === 'done') resolve({ data: m.data, dim: m.dim });
        else reject(new Error(m.message));
      }
    };
    w.addEventListener('message', handler);
    w.postMessage({ id, hf: spec.hf, texts, pooling: spec.pooling, batch: 16 });
  });
}

/* ---- IndexedDB cache ---- */
const DB = 'review-screener';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('embeddings');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const req = fn(d.transaction('embeddings', mode).objectStore('embeddings'));
      req.onsuccess = () => res(req.result as T);
      req.onerror = () => rej(req.error);
    });
  } catch { return undefined; }
}

export function fingerprint(texts: string[]): string {
  let h = 0x811c9dc5;
  for (const t of texts) for (let i = 0; i < t.length; i += 3) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${texts.length}-${(h >>> 0).toString(36)}`;
}

export async function embedDocs(spec: ModelSpec, texts: string[], onProgress?: EmbedProgress): Promise<Float32Array[]> {
  const key = `${spec.id}:${fingerprint(texts)}`;
  const cached = await idb<{ data: Float32Array; dim: number }>('readonly', (s) => s.get(key));
  let res = cached;
  if (!res) {
    res = await run(spec, texts.map((t) => spec.docPrefix + t.slice(0, 3000)), onProgress);
    await idb('readwrite', (s) => s.put(res, key));
  }
  const { data, dim } = res;
  return Array.from({ length: texts.length }, (_, i) => data.subarray(i * dim, (i + 1) * dim));
}

export async function embedQuery(spec: ModelSpec, text: string): Promise<Float32Array> {
  const { data } = await run(spec, [spec.queryPrefix + text]);
  return data;
}
