/// <reference lib="webworker" />
/**
 * Runs the Hugging Face model off the main thread so the page stays responsive.
 * Transformers.js is loaded from a CDN on first use (same library and version
 * as `npm i @huggingface/transformers`), and the model weights come from the
 * Hugging Face Hub. Both are cached by the browser after the first visit.
 * Only the model is downloaded; the texts never leave this device.
 */
const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

type Extractor = (t: string[], o: object) => Promise<{ data: Float32Array; dims: number[] }>;
const loaded = new Map<string, Promise<Extractor>>();

async function getExtractor(hf: string, post: (m: object) => void): Promise<Extractor> {
  if (!loaded.has(hf)) {
    loaded.set(hf, (async () => {
      const { pipeline } = (await import(/* @vite-ignore */ TRANSFORMERS)) as { pipeline: (task: string, model: string, opts: object) => Promise<Extractor> };
      const files = new Map<string, number>();
      const progress_callback = (e: { status: string; file?: string; progress?: number }) => {
        if (e.status === 'progress' && e.file) {
          files.set(e.file, e.progress || 0);
          const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
          post({ type: 'progress', phase: 'download', frac: avg / 100 });
        }
      };
      const hasGPU = 'gpu' in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
      try {
        if (hasGPU) return await pipeline('feature-extraction', hf, { device: 'webgpu', dtype: 'fp32', progress_callback });
      } catch { /* fall back to WebAssembly */ }
      return pipeline('feature-extraction', hf, { dtype: 'q8', progress_callback });
    })());
  }
  return loaded.get(hf)!;
}

self.onmessage = async (ev: MessageEvent) => {
  const { id, hf, texts, pooling, batch = 16 } = ev.data as { id: number; hf: string; texts: string[]; pooling: string; batch?: number };
  const post = (m: object) => self.postMessage({ id, ...m });
  try {
    const extractor = await getExtractor(hf, post);
    let out: Float32Array | null = null;
    let dim = 0;
    for (let i = 0; i < texts.length; i += batch) {
      const t = await extractor(texts.slice(i, i + batch), { pooling, normalize: true });
      dim = t.dims[t.dims.length - 1];
      out ||= new Float32Array(texts.length * dim);
      out.set(t.data, i * dim);
      post({ type: 'progress', phase: 'embed', frac: Math.min(1, (i + batch) / texts.length) });
    }
    self.postMessage({ id, type: 'done', data: out, dim }, out ? [out.buffer] : []);
  } catch (e) {
    loaded.delete(hf);
    post({ type: 'error', message: (e as Error)?.message || String(e) });
  }
};
