/**
 * The classifier: L2-regularised logistic regression with balanced class
 * weights, trained with accelerated (Nesterov) gradient descent.
 *
 * Screening data is very unbalanced (often 1–5% of records are relevant), so
 * each class gets the same total weight; otherwise the model would learn to
 * call everything "exclude".
 */
import { axpy, dot, type Vec } from './features';

export interface LogRegOptions {
  /** Inverse regularisation strength, as in scikit-learn (bigger = fits the labels more closely). */
  C?: number;
  iterations?: number;
}

export interface LinearModel { w: Float32Array; b: number }

export function trainLogReg(X: Vec[], y: (0 | 1)[], dim: number, opts: LogRegOptions = {}, extraWeights?: number[]): LinearModel {
  const { C = 1, iterations = 150 } = opts;
  const n = X.length;
  const nPos = y.filter((v) => v === 1).length;
  const nNeg = n - nPos;
  const w = new Float32Array(dim);
  let b = 0;
  if (!nPos || !nNeg) return { w, b: nPos ? 1 : -1 };

  // Balanced sample weights, scaled so they average 1.
  const sw = y.map((v, i) => (v ? n / (2 * nPos) : n / (2 * nNeg)) * (extraWeights?.[i] ?? 1));
  const lambda = 1 / (C * n);
  const maxW = Math.max(...sw);
  const step = 1 / (0.25 * maxW + lambda); // 1/L: features are unit length

  // Nesterov momentum: v = lookahead point.
  const prevW = new Float32Array(dim);
  let prevB = 0;
  const g = new Float32Array(dim);
  const vw = new Float32Array(dim);
  for (let t = 1; t <= iterations; t++) {
    const mom = (t - 1) / (t + 2);
    // lookahead
    for (let j = 0; j < dim; j++) vw[j] = w[j] + mom * (w[j] - prevW[j]);
    const vb = b + mom * (b - prevB);
    g.fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(-(dot(vw, X[i]) + vb)));
      const r = (sw[i] * (p - y[i])) / n;
      axpy(g, r, X[i]);
      gb += r;
    }
    prevW.set(w);
    prevB = b;
    for (let j = 0; j < dim; j++) w[j] = vw[j] - step * (g[j] + lambda * vw[j]);
    b = vb - step * gb;
  }
  return { w, b };
}

export function score(m: LinearModel, X: Vec[], out: Float32Array<ArrayBufferLike> = new Float32Array(X.length)): Float32Array<ArrayBufferLike> {
  for (let i = 0; i < X.length; i++) out[i] = dot(m.w, X[i]) + m.b;
  return out;
}
