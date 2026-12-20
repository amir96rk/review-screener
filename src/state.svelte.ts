import { parseFile, recordText, findDuplicates, type ParsedFile, type RecordItem, type Label } from './engine/parse';
import { tfidf, embeddingFeatures, type FeatureSet } from './engine/features';
import { Screener } from './engine/screener';
import { MODELS } from './engine/models';
import { embedDocs, embedQuery, fingerprint } from './embed';
import { searchWorks, addCitations } from './engine/openalex';
import { impactScores } from './engine/impact';

export type Tab = 'screen' | 'simulate' | 'export';

export const DEMO = {
  file: 'data/nagtegaal-2019.csv',
  name: 'Demo: nudging healthcare professionals (Nagtegaal et al., 2019)',
  question: 'Nudging healthcare professionals towards evidence-based medicine: interventions that change the choice architecture of clinical decisions',
  citation: 'Nagtegaal, R., Tummers, L., Noordegraaf, M., & Bekkers, V. (2019). Nudging healthcare professionals towards evidence-based medicine: A systematic scoping review. Journal of Behavioral Public Administration, 2(2).',
  doi: 'https://doi.org/10.30636/jbpa.22.71',
};

export const app = $state({
  fileName: '',
  records: [] as RecordItem[],
  format: '' as ParsedFile['format'] | '',
  warnings: [] as string[],
  duplicates: 0,
  /** Decisions that came with the file. */
  fileLabels: 0,
  /** 'decisions' = continue earlier screening; 'truth' = hidden answers for simulation/practice. */
  labelUse: 'truth' as 'decisions' | 'truth',
  isDemo: false,
  question: '',
  modelId: 'minilm',
  busy: false,
  status: '',
  frac: 0,
  error: '',
  ready: false,
  tab: 'screen' as Tab,
  /** Bumped whenever the (non-reactive) screener changes. */
  v: 0,
  /** The model that the current features were built with. */
  preparedWith: '',
  source: 'search' as 'search' | 'file',
  search: { query: '', limit: 200, fromYear: '', toYear: '', abstractsOnly: true, total: 0 },
  openalexKey: (typeof localStorage !== 'undefined' && localStorage.getItem('screener:openalex-key')) || '',
  /** 0–1: how much citation impact counts in the order. */
  impactWeight: 0.2,
  hasCitations: false,
});

/** Heavy objects stay outside Svelte's deep reactivity. */
export const engine: { features: FeatureSet | null; screener: Screener | null; tfidf: FeatureSet | null } = { features: null, screener: null, tfidf: null };

export const hasTruth = () => app.labelUse === 'truth' && app.fileLabels > 0;
export const truthOf = (id: number) => (hasTruth() ? app.records[id]?.label : undefined);

const storeKey = () => `screener:labels:${fingerprint(app.records.map((r) => r.title))}`;

export function loadText(name: string, text: string, demo = false) {
  const p = parseFile(name, text);
  app.fileName = name;
  app.records = p.records;
  app.format = p.format;
  app.warnings = p.warnings;
  app.duplicates = findDuplicates(p.records).reduce((s, g) => s + g.length - 1, 0);
  app.fileLabels = p.records.filter((r) => r.label != null).length;
  app.isDemo = demo;
  app.source = 'file';
  // Benchmark files (with label_included) are hidden answers by default; our own exports are earlier decisions.
  app.labelUse = demo || p.labelColumn?.toLowerCase().startsWith('label_') ? 'truth' : 'decisions';
  if (demo) app.question = DEMO.question;
  app.ready = false;
  app.error = '';
  app.tab = 'screen';
  engine.features = engine.screener = engine.tfidf = null;
  app.hasCitations = p.records.some((r) => r.citedBy != null);
  if (!p.records.length) app.error = p.warnings[0] || 'No records with a title or abstract were found in this file.';
}

/** Find articles in OpenAlex and use them as the records to screen. */
export async function runSearch() {
  const q = app.search.query.trim();
  if (!q) return;
  app.busy = true; app.error = ''; app.status = 'Searching OpenAlex…'; app.frac = 0;
  try {
    const { records, total } = await searchWorks(q, {
      limit: app.search.limit,
      fromYear: Number(app.search.fromYear) || undefined,
      toYear: Number(app.search.toYear) || undefined,
      abstractsOnly: app.search.abstractsOnly,
      apiKey: app.openalexKey || undefined,
      onProgress: (got, all) => { app.status = `Fetched ${got} of ${all} articles from OpenAlex…`; app.frac = got / (all || 1); },
    });
    loadRecords(`OpenAlex search: ${q}`, records);
    app.search.total = total;
    if (!app.question.trim()) app.question = q.replace(/\b(AND|OR|NOT)\b|["()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!records.length) app.error = 'OpenAlex found no articles for that search. Try fewer or broader words.';
  } catch (e) { app.error = (e as Error).message; }
  app.busy = false; app.status = ''; app.frac = 0;
}

function loadRecords(name: string, records: RecordItem[]) {
  app.fileName = name;
  app.records = records;
  app.format = '';
  app.warnings = [];
  app.duplicates = findDuplicates(records).reduce((s, g) => s + g.length - 1, 0);
  app.fileLabels = 0;
  app.isDemo = false;
  app.labelUse = 'decisions';
  app.ready = false;
  app.tab = 'screen';
  app.hasCitations = records.some((r) => r.citedBy != null);
  engine.features = engine.screener = engine.tfidf = null;
}

/** Look up citation counts for uploaded records (by DOI). */
export async function lookupCitations() {
  app.busy = true; app.error = ''; app.status = 'Looking up citation counts in OpenAlex…'; app.frac = 0;
  try {
    const n = await addCitations(app.records, { apiKey: app.openalexKey || undefined, onProgress: (d, t) => { app.frac = d / t; app.status = `Looked up ${d} of ${t} DOIs…`; } });
    app.records = [...app.records];
    app.hasCitations = n > 0 || app.records.some((r) => r.citedBy != null);
    if (!n) app.error = 'OpenAlex had no citation data for these DOIs.';
    applyImpact();
  } catch (e) { app.error = (e as Error).message; }
  app.busy = false; app.status = ''; app.frac = 0;
}

export function currentImpact() {
  return app.hasCitations ? impactScores(app.records) : null;
}

export function applyImpact() {
  engine.screener?.setImpact(currentImpact(), app.impactWeight);
  app.v++;
}

export function saveKey() {
  try { app.openalexKey ? localStorage.setItem('screener:openalex-key', app.openalexKey) : localStorage.removeItem('screener:openalex-key'); } catch { /* blocked */ }
}

export async function loadDemo() {
  app.busy = true; app.status = 'Loading the demo dataset…'; app.frac = 0;
  try {
    const res = await fetch(import.meta.env.BASE_URL + DEMO.file);
    loadText(DEMO.name, await res.text(), true);
  } catch (e) { app.error = `Could not load the demo: ${(e as Error).message}`; }
  app.busy = false; app.status = '';
}

export function getTfidf(): FeatureSet {
  return (engine.tfidf ||= tfidf(app.records.map(recordText)));
}

export async function prepare() {
  app.busy = true; app.error = ''; app.frac = 0;
  const texts = app.records.map(recordText);
  try {
    let f: FeatureSet;
    let query;
    if (app.modelId === 'tfidf') {
      app.status = 'Counting words and phrases (TF-IDF)…';
      await tick();
      f = getTfidf();
      if (app.question.trim()) query = await f.embedQuery!(app.question);
    } else {
      const spec = MODELS.find((m) => m.id === app.modelId)!;
      app.status = `Loading ${spec.label} from Hugging Face…`;
      const rows = await embedDocs(spec, texts, (phase, frac) => {
        app.status = phase === 'download' ? `Downloading ${spec.label} (~${spec.sizeMB} MB, once)…` : `Reading ${texts.length.toLocaleString()} titles and abstracts with ${spec.label}…`;
        app.frac = frac;
      });
      f = embeddingFeatures(rows);
      if (app.question.trim()) query = await embedQuery(spec, app.question);
    }
    // Keep decisions made so far when switching model or editing the question.
    const prev = engine.screener;
    const s = new Screener(f, { query, impact: currentImpact(), impactWeight: app.impactWeight });
    if (prev) for (const id of prev.history) s.label(id, prev.labels.get(id)!, false);
    else if (app.labelUse === 'decisions') {
      for (const r of app.records) if (r.label != null) s.label(r.id, r.label, false);
      restoreLocal(s);
    } else restoreLocal(s);
    s.rank();
    engine.features = f;
    engine.screener = s;
    app.preparedWith = app.modelId;
    app.ready = true;
    app.v++;
  } catch (e) {
    app.error = `The model could not be loaded: ${(e as Error).message}. Check your connection, or choose TF-IDF, which needs no download.`;
  }
  app.busy = false; app.status = ''; app.frac = 0;
}

export function decide(id: number, l: Label) {
  engine.screener!.label(id, l);
  saveLocal();
  app.v++;
}

export function undo() {
  engine.screener?.undo();
  saveLocal();
  app.v++;
}

export function resetDecisions() {
  const s = engine.screener;
  if (!s) return;
  s.labels.clear(); s.history = []; s.rank();
  localStorage.removeItem(storeKey());
  app.v++;
}

/* Decisions are also kept in this browser (localStorage) so a refresh does not lose work. */
function saveLocal() {
  const s = engine.screener;
  if (!s) return;
  try { localStorage.setItem(storeKey(), JSON.stringify(s.history.map((id) => [id, s.labels.get(id)]))); } catch { /* storage full or blocked */ }
}
function restoreLocal(s: Screener) {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey()) || '[]') as [number, Label][];
    for (const [id, l] of saved) if (id < app.records.length && !s.labels.has(id)) s.label(id, l, false);
  } catch { /* ignore */ }
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
