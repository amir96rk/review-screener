/**
 * Hugging Face models the app can use. All are small sentence-transformer
 * models converted to ONNX, so they run in the browser with Transformers.js
 * (WebGPU when available, otherwise WebAssembly). Each is downloaded once and
 * then cached by the browser.
 */
export interface ModelSpec {
  id: string;
  /** Model id on the Hugging Face Hub (ONNX weights). */
  hf: string;
  /** The original model it was converted from. */
  source: string;
  label: string;
  sizeMB: number;
  pooling: 'mean' | 'cls';
  /** Some retrieval models expect an instruction in front of the query. */
  queryPrefix: string;
  docPrefix: string;
  note: string;
}

export const MODELS: ModelSpec[] = [
  {
    id: 'minilm',
    hf: 'Xenova/all-MiniLM-L6-v2',
    source: 'sentence-transformers/all-MiniLM-L6-v2',
    label: 'all-MiniLM-L6-v2 (fast)',
    sizeMB: 23,
    pooling: 'mean',
    queryPrefix: '',
    docPrefix: '',
    note: 'General-purpose English model trained on over 1 billion sentence pairs. Quick to download and run.',
  },
  {
    id: 'bge-small',
    hf: 'Xenova/bge-small-en-v1.5',
    source: 'BAAI/bge-small-en-v1.5',
    label: 'bge-small-en-v1.5 (better for search)',
    sizeMB: 34,
    pooling: 'cls',
    queryPrefix: 'Represent this sentence for searching relevant passages: ',
    docPrefix: '',
    note: 'Retrieval model from BAAI, strong on search benchmarks (MTEB) for its size.',
  },
];
