/**
 * Reading reference files: CSV/TSV, RIS (Zotero, EndNote, Mendeley, Rayyan,
 * Covidence, Scopus, Web of Science) and PubMed/MEDLINE text exports.
 * Everything runs in the browser; nothing is uploaded.
 */

export type Label = 1 | 0;

export interface RecordItem {
  /** Position in the original file (0-based), used as a stable id. */
  id: number;
  title: string;
  abstract: string;
  year?: string;
  doi?: string;
  authors?: string;
  journal?: string;
  /** A decision that came with the file (e.g. label_included, or an earlier export). */
  label?: Label;
  /** Citation count (from OpenAlex, or a "cited by" column in the file). */
  citedBy?: number;
  /** Citation impact for ranking, 0–1 (see engine/impact.ts). */
  impact?: number;
  /** Open-access status from OpenAlex. */
  oa?: boolean;
  oaUrl?: string;
  openalex?: string;
}

export interface ParsedFile {
  records: RecordItem[];
  format: 'csv' | 'ris' | 'pubmed';
  /** Name of the column the labels were read from, if any. */
  labelColumn?: string;
  warnings: string[];
}

/* ------------------------------------------------------------------ CSV */

export function parseDelimited(text: string, delim?: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  if (!delim) {
    const head = text.slice(0, text.indexOf('\n') > 0 ? text.indexOf('\n') : text.length);
    const counts = [',', ';', '\t'].map((d) => [d, head.split(d).length] as const);
    delim = counts.sort((a, b) => b[1] - a[1])[0][0];
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const COLS = {
  title: ['title', 'ti', 'primary title', 'article title', 'document title', 'titles'],
  abstract: ['abstract', 'ab', 'abstract note', 'abstracts', 'summary'],
  year: ['year', 'py', 'publication year', 'pubyear', 'date'],
  doi: ['doi', 'do', 'di'],
  authors: ['authors', 'author', 'au', 'author full names'],
  journal: ['journal', 'source title', 'source', 'publication title', 'jo', 'secondary title'],
  citedBy: ['cited by', 'cited_by_count', 'citations', 'times cited', 'tc', 'z9', 'cited_by'],
  label: ['label_included', 'included', 'label', 'decision', 'screening decision', 'include', 'final_decision', 'label_abstract_screening'],
};

function findCol(header: string[], names: string[]): number {
  const h = header.map((x) => x.trim().toLowerCase());
  for (const n of names) {
    const i = h.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

export function toLabel(v: string | undefined): Label | undefined {
  if (v == null) return undefined;
  const s = v.trim().toLowerCase();
  if (['1', 'yes', 'y', 'true', 'include', 'included', 'relevant'].includes(s)) return 1;
  if (['0', 'no', 'n', 'false', 'exclude', 'excluded', 'irrelevant'].includes(s)) return 0;
  return undefined;
}

export function parseCSV(text: string): ParsedFile {
  const rows = parseDelimited(text);
  const warnings: string[] = [];
  if (rows.length < 2) return { records: [], format: 'csv', warnings: ['The file has no data rows.'] };
  const header = rows[0];
  const col = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, findCol(header, v)])) as Record<keyof typeof COLS, number>;
  if (col.title < 0 && col.abstract < 0) {
    warnings.push(`No "title" or "abstract" column found. Columns in the file: ${header.slice(0, 12).join(', ')}.`);
    return { records: [], format: 'csv', warnings };
  }
  // Prefer the final (full-text) decision over the abstract-screening one when both exist.
  const labelColumn = col.label >= 0 ? header[col.label].trim() : undefined;
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const records: RecordItem[] = rows.slice(1).map((r, id) => ({
    id,
    title: get(r, col.title),
    abstract: get(r, col.abstract),
    year: get(r, col.year).slice(0, 4) || undefined,
    doi: cleanDoi(get(r, col.doi)),
    authors: get(r, col.authors) || undefined,
    journal: get(r, col.journal) || undefined,
    label: col.label >= 0 ? toLabel(r[col.label]) : undefined,
    citedBy: col.citedBy >= 0 && /^\d+$/.test(get(r, col.citedBy)) ? Number(get(r, col.citedBy)) : undefined,
  }));
  return { records: records.filter((r) => r.title || r.abstract).map((r, id) => ({ ...r, id })), format: 'csv', labelColumn, warnings };
}

/* ------------------------------------------------------------------ RIS */

export function parseRIS(text: string): ParsedFile {
  const records: RecordItem[] = [];
  let cur: Record<string, string[]> = {};
  const flush = () => {
    if (Object.keys(cur).length) {
      const first = (...tags: string[]) => tags.map((t) => cur[t]?.join(' ')).find(Boolean) || '';
      const r: RecordItem = {
        id: records.length,
        title: first('TI', 'T1', 'CT', 'BT'),
        abstract: first('AB', 'N2'),
        year: first('PY', 'Y1', 'DA').slice(0, 4) || undefined,
        doi: cleanDoi(first('DO')),
        authors: (cur.AU || cur.A1 || []).join('; ') || undefined,
        journal: first('JO', 'JF', 'T2', 'JA') || undefined,
      };
      // Labels written by this tool's own RIS export, or by ASReview / Rayyan style keywords.
      const kw = (cur.KW || []).map((k) => k.toLowerCase());
      if (kw.includes('screener:include') || kw.includes('asreview_relevant')) r.label = 1;
      else if (kw.includes('screener:exclude') || kw.includes('asreview_irrelevant')) r.label = 0;
      if (r.title || r.abstract) records.push(r);
    }
    cur = {};
  };
  let last = '';
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = raw.match(/^([A-Z][A-Z0-9])  -\s?(.*)$/);
    if (m) {
      const [, tag, val] = m;
      if (tag === 'ER') { flush(); last = ''; continue; }
      (cur[tag] ||= []).push(val.trim());
      last = tag;
    } else if (last && raw.trim()) {
      const arr = cur[last];
      arr[arr.length - 1] += ' ' + raw.trim();
    }
  }
  flush();
  const hasLabels = records.some((r) => r.label != null);
  return { records, format: 'ris', labelColumn: hasLabels ? 'KW' : undefined, warnings: [] };
}

/* ------------------------------------------------------------ PubMed */

export function parsePubMed(text: string): ParsedFile {
  const records: RecordItem[] = [];
  for (const block of text.replace(/^\uFEFF/, '').split(/\r?\n\s*\r?\n(?=PMID-)/)) {
    const cur: Record<string, string[]> = {};
    let last = '';
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^([A-Z]{2,4})\s*- (.*)$/);
      if (m) { (cur[m[1]] ||= []).push(m[2].trim()); last = m[1]; }
      else if (last && /^\s{4,}/.test(line)) { const a = cur[last]; a[a.length - 1] += ' ' + line.trim(); }
    }
    if (!cur.PMID) continue;
    const doi = (cur.AID || cur.LID || []).find((x) => /\[doi\]/.test(x))?.replace(/\s*\[doi\]/, '');
    records.push({
      id: records.length,
      title: (cur.TI || []).join(' '),
      abstract: (cur.AB || []).join(' '),
      year: (cur.DP || [''])[0].slice(0, 4) || undefined,
      doi: cleanDoi(doi || ''),
      authors: (cur.AU || []).join('; ') || undefined,
      journal: (cur.JT || cur.TA || [])[0],
    });
  }
  return { records: records.filter((r) => r.title || r.abstract), format: 'pubmed', warnings: [] };
}

/* ------------------------------------------------------------ helpers */

function cleanDoi(s: string): string | undefined {
  const m = s.match(/10\.\d{4,9}\/\S+/);
  return m ? m[0].replace(/[.,;]$/, '') : undefined;
}

/** Picks the parser from the file name, falling back to sniffing the content. */
export function parseFile(name: string, text: string): ParsedFile {
  const ext = name.toLowerCase().split('.').pop() || '';
  if (ext === 'ris' || /^TY  - /m.test(text.slice(0, 2000))) return parseRIS(text);
  if (ext === 'nbib' || /^PMID- /m.test(text.slice(0, 2000))) return parsePubMed(text);
  return parseCSV(text);
}

/** Text given to the models: title and abstract. */
export function recordText(r: RecordItem): string {
  return [r.title, r.abstract].filter(Boolean).join('. ');
}

/** Duplicate check on normalised titles (common after merging database exports). */
export function findDuplicates(records: RecordItem[]): number[][] {
  const by = new Map<string, number[]>();
  for (const r of records) {
    const key = r.doi?.toLowerCase() || r.title.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (key.length < 12) continue;
    (by.get(key) || by.set(key, []).get(key)!).push(r.id);
  }
  return [...by.values()].filter((g) => g.length > 1);
}
