/**
 * Active learning for screening ("researcher in the loop"):
 *
 *   1. Before any decisions, records are ordered by similarity to your review
 *      question (or randomly if you give none).
 *   2. As soon as you have marked at least one relevant and one irrelevant
 *      record, a classifier is trained on your decisions and every unscreened
 *      record is re-ranked, so the most likely relevant one is shown next.
 *   3. Repeat after each decision.
 *
 * You still read and decide on every record you screen; the model only
 * changes the order. This is the "certainty-based" strategy used by tools
 * such as ASReview.
 */
import { dot, toDense, type FeatureSet, type Vec } from './features';
import { score, trainLogReg, type LinearModel, type LogRegOptions } from './model';
import type { Label } from './parse';
import { percentiles } from './impact';

export interface ScreenerOptions extends LogRegOptions {
  /** The review question / inclusion criteria, already turned into a vector. */
  query?: Vec;
  /** Weight of the review question as an extra "relevant" example once training starts (0 = off). */
  queryWeight?: number;
  seed?: number;
  /** Citation impact per record (0–1) and how much it counts in the order (0 = relevance only). */
  impact?: Float32Array | null;
  impactWeight?: number;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Phase = 'random' | 'question' | 'model';

export class Screener {
  readonly f: FeatureSet;
  readonly opts: ScreenerOptions;
  labels = new Map<number, Label>();
  /** Record ids in the order they were screened. */
  history: number[] = [];
  scores: Float32Array<ArrayBufferLike>;
  /** What the screening order is based on: relevance, or relevance mixed with citation impact. */
  order: Float32Array<ArrayBufferLike>;
  phase: Phase = 'random';
  model?: LinearModel;
  private queryDense?: Float32Array;

  constructor(f: FeatureSet, opts: ScreenerOptions = {}) {
    this.f = f;
    this.opts = { queryWeight: 1, seed: 1, ...opts };
    this.scores = new Float32Array(f.vectors.length);
    this.order = this.scores;
    if (opts.query) this.queryDense = toDense(opts.query, f.dim);
    this.rank();
  }

  get counts() {
    let inc = 0;
    for (const v of this.labels.values()) inc += v;
    return { screened: this.labels.size, included: inc, excluded: this.labels.size - inc, total: this.f.vectors.length };
  }

  /** Consecutive irrelevant decisions at the end of the history. */
  get excludeStreak(): number {
    let s = 0;
    for (let i = this.history.length - 1; i >= 0 && this.labels.get(this.history[i]) === 0; i--) s++;
    return s;
  }

  rank() {
    const X = this.f.vectors;
    const ids = [...this.labels.keys()];
    const y = ids.map((i) => this.labels.get(i)!);
    const hasBoth = y.includes(1) && y.includes(0);
    if (hasBoth) {
      const Xs = ids.map((i) => X[i]);
      const ys = y.slice();
      const ew: number[] = ids.map(() => 1);
      if (this.opts.query && this.opts.queryWeight) { Xs.push(this.opts.query); ys.push(1); ew.push(this.opts.queryWeight); }
      this.model = trainLogReg(Xs, ys, this.f.dim, this.opts, ew);
      score(this.model, X, this.scores);
      this.phase = 'model';
    } else if (this.queryDense) {
      for (let i = 0; i < X.length; i++) this.scores[i] = dot(this.queryDense, X[i]);
      this.phase = 'question';
    } else {
      const rnd = mulberry32(this.opts.seed!);
      for (let i = 0; i < X.length; i++) this.scores[i] = rnd();
      this.phase = 'random';
    }
    this.blend();
  }

  /** Mixes relevance with citation impact: (1 − w) × relevance percentile + w × impact. */
  blend() {
    const w = this.opts.impactWeight ?? 0;
    const imp = this.opts.impact;
    if (!imp || w <= 0) { this.order = this.scores; return; }
    const rel = percentiles(this.scores);
    this.order = Float32Array.from(rel, (r, i) => (1 - w) * r + w * imp[i]);
  }

  setImpact(impact: Float32Array | null, weight: number) {
    this.opts.impact = impact;
    this.opts.impactWeight = weight;
    this.blend();
  }

  /** Unscreened record ids, best first. */
  ranking(limit = Infinity): number[] {
    const ids: number[] = [];
    for (let i = 0; i < this.scores.length; i++) if (!this.labels.has(i)) ids.push(i);
    ids.sort((a, b) => this.order[b] - this.order[a]);
    return ids.slice(0, limit);
  }

  next(): number | undefined {
    let best = -1, bs = -Infinity;
    for (let i = 0; i < this.scores.length; i++) if (!this.labels.has(i) && this.order[i] > bs) { bs = this.order[i]; best = i; }
    return best < 0 ? undefined : best;
  }

  label(id: number, l: Label, retrain = true) {
    if (!this.labels.has(id)) this.history.push(id);
    this.labels.set(id, l);
    if (retrain) this.rank();
  }

  undo(): number | undefined {
    const id = this.history.pop();
    if (id != null) { this.labels.delete(id); this.rank(); }
    return id;
  }

  /** Probability-like relevance (0–1) for display. */
  relevance(id: number): number {
    const s = this.scores[id];
    return this.phase === 'model' ? 1 / (1 + Math.exp(-s)) : this.phase === 'question' ? Math.max(0, s) : NaN;
  }

  /** Why is this record ranked here? */
  explain(id: number, k = 6): { terms?: { term: string; weight: number }[]; similar?: { id: number; sim: number } } {
    const v = this.f.vectors[id];
    const out: ReturnType<Screener['explain']> = {};
    if (this.f.vocab && !(v instanceof Float32Array)) {
      const w = this.model?.w || this.queryDense;
      if (w) {
        const t = Array.from(v.idx, (j, kk) => ({ term: this.f.vocab![j], weight: w[j] * v.val[kk] }));
        out.terms = t.filter((x) => x.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, k);
      }
    }
    // Most similar record already marked relevant.
    const dv = toDense(v, this.f.dim);
    let best = -1, bs = -Infinity;
    for (const [i, l] of this.labels) if (l === 1 && i !== id) { const s = dot(dv, this.f.vectors[i]); if (s > bs) { bs = s; best = i; } }
    if (best >= 0) out.similar = { id: best, sim: bs };
    return out;
  }
}
