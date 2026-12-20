/**
 * Citation impact as a 0–1 score, so it can be mixed with relevance.
 *
 * Raw citation counts favour old papers: a 2005 paper has had 20 years to be
 * cited, a 2024 paper two. So we use, in order of preference:
 *  1. OpenAlex's normalised citation percentile: how the paper's citations
 *     compare with papers of the same field, year and type (0–1).
 *  2. Otherwise, citations per year since publication, as a percentile within
 *     your own set of records.
 * Records with no citation data get a neutral 0.5.
 */
import type { RecordItem } from './parse';

export function percentiles(values: ArrayLike<number>): Float32Array<ArrayBufferLike> {
  const n = values.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const out = new Float32Array(n);
  for (let k = 0; k < n; ) {
    let j = k;
    while (j + 1 < n && values[order[j + 1]] === values[order[k]]) j++;
    const p = n > 1 ? (k + j) / 2 / (n - 1) : 0.5; // ties share the average rank
    for (let t = k; t <= j; t++) out[order[t]] = p;
    k = j + 1;
  }
  return out;
}

export function impactScores(records: RecordItem[], now = new Date().getFullYear()): Float32Array | null {
  if (!records.some((r) => r.citedBy != null)) return null;
  const perYear = records.map((r) => (r.citedBy == null ? NaN : r.citedBy / Math.max(1, now - Number(r.year || now) + 1)));
  const known = perYear.map((v, i) => [v, i] as const).filter(([v]) => !Number.isNaN(v));
  const pct = percentiles(known.map(([v]) => Math.log1p(v)));
  const fallback = new Float32Array(records.length).fill(0.5);
  known.forEach(([, i], k) => (fallback[i] = pct[k]));
  return Float32Array.from(records, (r, i) => r.impact ?? fallback[i]);
}

export function perYear(r: RecordItem, now = new Date().getFullYear()): number | undefined {
  return r.citedBy == null ? undefined : r.citedBy / Math.max(1, now - Number(r.year || now) + 1);
}
