/**
 * Turning records into numbers (feature vectors).
 *
 *  - TF-IDF: classic bag of words + two-word phrases. No download, very fast.
 *  - Embeddings: a sentence-transformer model from Hugging Face turns each
 *    title + abstract into a 384-number vector that captures meaning, so
 *    "myocardial infarction" and "heart attack" end up close together.
 *
 * Both kinds of vector are L2-normalised, so a dot product is cosine similarity.
 */

export interface Sparse { idx: Int32Array; val: Float32Array }
export type Vec = Sparse | Float32Array;

export interface FeatureSet {
  kind: 'tfidf' | 'embedding';
  dim: number;
  vectors: Vec[];
  /** TF-IDF only: the word or phrase for each dimension (for explanations). */
  vocab?: string[];
  /** Turns a free-text query (the review question) into the same space. */
  embedQuery?: (text: string) => Promise<Vec> | Vec;
}

export const isSparse = (v: Vec): v is Sparse => !(v instanceof Float32Array);

export function dot(w: Float32Array, v: Vec): number {
  let s = 0;
  if (isSparse(v)) for (let k = 0; k < v.idx.length; k++) s += w[v.idx[k]] * v.val[k];
  else for (let k = 0; k < v.length; k++) s += w[k] * v[k];
  return s;
}

/** Adds a*v to w in place. */
export function axpy(w: Float32Array, a: number, v: Vec) {
  if (isSparse(v)) for (let k = 0; k < v.idx.length; k++) w[v.idx[k]] += a * v.val[k];
  else for (let k = 0; k < v.length; k++) w[k] += a * v[k];
}

export function toDense(v: Vec, dim: number): Float32Array {
  if (!isSparse(v)) return v;
  const d = new Float32Array(dim);
  for (let k = 0; k < v.idx.length; k++) d[v.idx[k]] = v.val[k];
  return d;
}

export function cosine(a: Vec, b: Vec, dim: number): number {
  return dot(toDense(a, dim), b);
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

/* --------------------------------------------------------------- TF-IDF */

// A compact English stop list (articles, pronouns, auxiliaries, prepositions).
const STOP = new Set(
  ('a an and are as at be been being but by can could did do does for from had has have he her his i if in into is it its ' +
    'may might more most must no nor not of on or our she should so such than that the their them then there these they this ' +
    'those to too was we were what when where which while who whom why will with would you your also however both each other ' +
    'between during after before about above below over under within without among via vs versus et al using used use based ' +
    'study studies').split(' '),
);

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z][a-z0-9-]*[a-z0-9]|[a-z]/g) || [];
  return words.filter((w) => w.length > 1 && !STOP.has(w));
}

function terms(text: string, bigrams: boolean): string[] {
  const t = tokenize(text);
  if (!bigrams) return t;
  const out = t.slice();
  for (let i = 0; i + 1 < t.length; i++) out.push(t[i] + ' ' + t[i + 1]);
  return out;
}

export interface TfidfOptions { bigrams?: boolean; minDf?: number; maxDfRatio?: number }

export function tfidf(texts: string[], opts: TfidfOptions = {}): FeatureSet {
  const { bigrams = true, minDf = 2, maxDfRatio = 0.95 } = opts;
  const docs = texts.map((t) => terms(t, bigrams));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const N = texts.length;
  const vocab: string[] = [];
  const index = new Map<string, number>();
  const minD = N < 20 ? 1 : minDf;
  for (const [w, c] of df) if (c >= minD && c <= Math.max(1, maxDfRatio * N)) { index.set(w, vocab.length); vocab.push(w); }
  const idf = new Float32Array(vocab.length);
  for (const [w, i] of index) idf[i] = Math.log((1 + N) / (1 + df.get(w)!)) + 1; // scikit-learn's smooth idf

  const vectorize = (d: string[]): Sparse => {
    const tf = new Map<number, number>();
    for (const w of d) { const i = index.get(w); if (i != null) tf.set(i, (tf.get(i) || 0) + 1); }
    const idx = Int32Array.from([...tf.keys()].sort((a, b) => a - b));
    const val = new Float32Array(idx.length);
    let n = 0;
    idx.forEach((i, k) => { val[k] = (1 + Math.log(tf.get(i)!)) * idf[i]; n += val[k] * val[k]; }); // sublinear tf
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < val.length; k++) val[k] /= n;
    return { idx, val };
  };

  return { kind: 'tfidf', dim: vocab.length, vocab, vectors: docs.map(vectorize), embedQuery: (q) => vectorize(terms(q, bigrams)) };
}

/* ----------------------------------------------------------- Embeddings */

export function embeddingFeatures(rows: ArrayLike<number>[], embedQuery?: (t: string) => Promise<Vec>): FeatureSet {
  const vectors = Array.from(rows, (r) => normalize(Float32Array.from(r)));
  return { kind: 'embedding', dim: vectors[0]?.length || 0, vectors, embedQuery };
}
