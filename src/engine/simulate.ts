/**
 * Simulation: replay a finished screening (where every record already has a
 * true include/exclude decision) to measure how much reading the model would
 * have saved. This is how screening tools are evaluated in research.
 *
 * Metrics
 *  - Recall@x%: share of the relevant records found after screening x% of all records.
 *  - WSS@95%: "work saved over sampling". The share of records you would not
 *    need to read to find 95% of the relevant ones, compared with reading in
 *    random order (Cohen et al., 2006). Higher is better; 0 = no better than random.
 *
 * Following ASReview's convention, the "prior knowledge" records you start
 * with (e.g. one known relevant and one irrelevant paper) are left out of the
 * metrics, because you did not have to find them.
 */
import type { FeatureSet, Vec } from './features';
import type { Label } from './parse';
import { mulberry32, Screener } from './screener';

export interface SimOptions {
  priorIncluded?: number;
  priorExcluded?: number;
  query?: Vec;
  queryWeight?: number;
  C?: number;
  seed?: number;
  impact?: Float32Array | null;
  impactWeight?: number;
  /** Retrain after this share of the records screened so far (keeps long simulations fast). */
  batchFraction?: number;
  onProgress?: (found: number, total: number, screened: number) => void | Promise<void>;
}

export interface SimResult {
  N: number;
  R: number;
  /** For each relevant record (in the order found): how many records had been screened at that point. */
  foundAt: number[];
  priors: number[];
  wss95: number;
  wss100: number;
  recall10: number;
  recall20: number;
}

export async function simulate(f: FeatureSet, truth: Label[], o: SimOptions = {}): Promise<SimResult> {
  const { priorIncluded = 1, priorExcluded = 1, seed = 1, batchFraction = 0.02 } = o;
  const rnd = mulberry32(seed);
  const pick = (ids: number[], k: number) => {
    const a = ids.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, k);
  };
  const inc = truth.flatMap((l, i) => (l === 1 ? [i] : []));
  const exc = truth.flatMap((l, i) => (l === 0 ? [i] : []));
  const priors = [...pick(inc, priorIncluded), ...pick(exc, priorExcluded)];

  const s = new Screener(f, { query: o.query, queryWeight: o.queryWeight ?? 1, C: o.C, seed, impact: o.impact, impactWeight: o.impactWeight });
  for (const p of priors) s.label(p, truth[p], false);
  s.rank();

  const N = truth.length - priors.length;
  const R = inc.length - priors.filter((p) => truth[p] === 1).length;
  const foundAt: number[] = [];
  let screened = 0, sinceTrain = 0;
  while (foundAt.length < R) {
    const id = s.next();
    if (id == null) break;
    s.label(id, truth[id], false);
    screened++; sinceTrain++;
    if (truth[id] === 1) foundAt.push(screened);
    if (sinceTrain >= Math.max(1, Math.floor(screened * batchFraction))) {
      s.rank();
      sinceTrain = 0;
      if (o.onProgress && screened % 20 === 0) await o.onProgress(foundAt.length, R, screened);
    }
  }
  return { N, R, foundAt, priors, ...metrics(foundAt, N, R) };
}

export function metrics(foundAt: number[], N: number, R: number) {
  const needed = (r: number) => foundAt[Math.max(0, Math.ceil(r * R) - 1)] ?? N;
  const wss = (r: number) => (N - needed(r)) / N - (1 - r);
  const recallAt = (frac: number) => foundAt.filter((x) => x <= Math.floor(frac * N)).length / (R || 1);
  return { wss95: wss(0.95), wss100: wss(1), recall10: recallAt(0.1), recall20: recallAt(0.2) };
}

/** Cumulative "relevant found" after each screened record, downsampled for charts. */
export function curve(foundAt: number[], N: number, points = 200): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [{ x: 0, y: 0 }];
  const step = Math.max(1, Math.floor(N / points));
  let k = 0;
  for (let x = step; x <= N; x += step) {
    while (k < foundAt.length && foundAt[k] <= x) k++;
    out.push({ x, y: k });
  }
  if (out[out.length - 1].x !== N) out.push({ x: N, y: foundAt.length });
  return out;
}
