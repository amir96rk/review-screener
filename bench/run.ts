/**
 * Benchmark: simulate screening on published systematic reviews and report
 * WSS@95% and Recall@10%, averaged over several random starting points.
 *
 *   npm run data            # once: download the datasets
 *   npm run bench           # all models
 *   npm run bench -- tfidf  # only some models
 *
 * Embeddings are computed with Transformers.js (the same library and models
 * the browser app uses) and cached in bench/cache/.
 */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { parseCSV, recordText, type Label } from '../src/engine/parse';
import { embeddingFeatures, tfidf, type FeatureSet } from '../src/engine/features';
import { simulate, type SimResult } from '../src/engine/simulate';
import { MODELS } from '../src/engine/models';

const here = (p: string) => new URL(p, import.meta.url);
const datasets: { id: string; title: string; topic: string; records: number; included: number; license: string; reference: string }[] = JSON.parse(await readFile(here('./datasets.json'), 'utf8'));
const want = process.argv.slice(2);
const models = ['tfidf', ...MODELS.map((m) => m.id)].filter((m) => !want.length || want.includes(m));
const SEEDS = [1, 2, 3, 4, 5];
await mkdir(here('./cache/'), { recursive: true });

async function embedAll(model: string, texts: string[], cacheFile: URL): Promise<Float32Array[]> {
  const dim = 384;
  try {
    await access(cacheFile);
    const buf = new Float32Array((await readFile(cacheFile)).buffer.slice(0));
    return Array.from({ length: buf.length / dim }, (_, i) => buf.subarray(i * dim, (i + 1) * dim));
  } catch {}
  const { pipeline } = await import('@huggingface/transformers');
  const spec = MODELS.find((m) => m.id === model)!;
  const extractor = await pipeline('feature-extraction', spec.hf, { dtype: 'q8' });
  const out = new Float32Array(texts.length * dim);
  const B = 32;
  const t0 = Date.now();
  for (let i = 0; i < texts.length; i += B) {
    const t = await extractor(texts.slice(i, i + B).map((x) => spec.docPrefix + x), { pooling: spec.pooling, normalize: true });
    out.set(t.data as Float32Array, i * dim);
    if ((i / B) % 20 === 0) process.stdout.write(`\r  ${model}: ${i + B}/${texts.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  process.stdout.write('\n');
  await writeFile(cacheFile, Buffer.from(out.buffer));
  return Array.from({ length: texts.length }, (_, i) => out.subarray(i * dim, (i + 1) * dim));
}

async function queryVec(model: string, text: string) {
  const { pipeline } = await import('@huggingface/transformers');
  const spec = MODELS.find((m) => m.id === model)!;
  const extractor = await pipeline('feature-extraction', spec.hf, { dtype: 'q8' });
  const t = await extractor([spec.queryPrefix + text], { pooling: spec.pooling, normalize: true });
  return Float32Array.from(t.data as Float32Array);
}

type Row = { dataset: string; model: string; start: string; wss95: number; recall10: number; recall20: number; sd_wss95: number; seconds: number };
const rows: Row[] = [];
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));

for (const d of datasets) {
  let file: string;
  try { file = await readFile(here(`./data/${d.id}.csv`), 'utf8'); } catch { console.log(`skip ${d.id} (run npm run data)`); continue; }
  const parsed = parseCSV(file);
  const recs = parsed.records.filter((r) => r.label != null);
  const truth = recs.map((r) => r.label as Label);
  const texts = recs.map(recordText);
  console.log(`${d.id}: ${recs.length} records, ${truth.filter((x) => x === 1).length} relevant`);
  for (const m of models) {
    let f: FeatureSet;
    let q;
    if (m === 'tfidf') { f = tfidf(texts); q = f.embedQuery!(d.title) as Float32Array; }
    else {
      try {
        f = embeddingFeatures(await embedAll(m, texts, here(`./cache/${d.id}.${m}.f32`)));
        q = await queryVec(m, d.title);
      } catch (e) { console.log(`  ${m}: could not load the model (${(e as Error).message.slice(0, 120)})`); continue; }
    }
    for (const start of ['1+1 papers', 'question only']) {
      const t0 = Date.now();
      const res: SimResult[] = [];
      for (const seed of SEEDS) {
        res.push(await simulate(f, truth, start === '1+1 papers' ? { seed } : { seed, priorIncluded: 0, priorExcluded: 0, query: q }));
        if (start === 'question only') break; // deterministic: no random start
      }
      const row = { dataset: d.id, model: m, start, wss95: mean(res.map((r) => r.wss95)), sd_wss95: sd(res.map((r) => r.wss95)), recall10: mean(res.map((r) => r.recall10)), recall20: mean(res.map((r) => r.recall20)), seconds: (Date.now() - t0) / 1000 / res.length };
      rows.push(row);
      console.log(`  ${m.padEnd(10)} ${start.padEnd(14)} WSS@95 ${(row.wss95 * 100).toFixed(1)}%  Recall@10 ${(row.recall10 * 100).toFixed(1)}%  (${row.seconds.toFixed(1)} s/run)`);
    }
  }
}

// Keep earlier results for models not run this time.
let old: Row[] = [];
try { old = JSON.parse(await readFile(here('./results.json'), 'utf8')).rows; } catch {}
const ran = new Set(rows.map((r) => r.model));
const all = [...old.filter((r) => !ran.has(r.model)), ...rows];
await writeFile(here('./results.json'), JSON.stringify({ date: new Date().toISOString().slice(0, 10), seeds: SEEDS.length, rows: all }, null, 2));
console.log('\nSaved bench/results.json');
