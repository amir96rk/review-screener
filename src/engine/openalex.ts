/**
 * Article search and citation counts from OpenAlex (https://openalex.org), a
 * free, open index of about 250 million scholarly works, paywalled and open
 * access alike. Calls go straight from the visitor's browser to OpenAlex.
 *
 * Why not Google Scholar? It has no public API and its terms do not allow
 * automated access, so a public tool cannot use it. OpenAlex citation counts
 * are usually lower than Scholar's (Scholar also counts theses, slides and
 * other grey literature) but follow the same pattern.
 *
 * Basic queries need no key. A free OpenAlex key (stored only in this browser)
 * raises the daily allowance.
 */
import type { RecordItem } from './parse';

const API = 'https://api.openalex.org';
const SELECT = 'id,doi,title,publication_year,cited_by_count,citation_normalized_percentile,open_access,abstract_inverted_index,authorships,primary_location,type';

interface Work {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  cited_by_count?: number;
  citation_normalized_percentile?: { value?: number | null } | null;
  open_access?: { is_oa?: boolean; oa_url?: string | null } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null } | null;
}

export function invertAbstract(inv?: Record<string, number[]> | null): string {
  if (!inv) return '';
  const words: string[] = [];
  for (const [w, pos] of Object.entries(inv)) for (const p of pos) words[p] = w;
  return words.filter((w) => w != null).join(' ');
}

function toRecord(w: Work, id: number): RecordItem {
  const authors = (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean) as string[];
  return {
    id,
    title: w.title || '',
    abstract: invertAbstract(w.abstract_inverted_index),
    year: w.publication_year ? String(w.publication_year) : undefined,
    doi: w.doi?.replace(/^https?:\/\/doi\.org\//, '') || undefined,
    authors: authors.length > 6 ? authors.slice(0, 6).join('; ') + '; et al.' : authors.join('; ') || undefined,
    journal: w.primary_location?.source?.display_name || undefined,
    citedBy: w.cited_by_count ?? 0,
    impact: w.citation_normalized_percentile?.value ?? undefined,
    oa: !!w.open_access?.is_oa,
    oaUrl: w.open_access?.oa_url || undefined,
    openalex: w.id,
  };
}

async function get(path: string, params: Record<string, string>, apiKey?: string): Promise<{ results: Work[]; meta: { count: number } }> {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  if (apiKey) u.searchParams.set('api_key', apiKey);
  const res = await fetch(u);
  if (res.status === 429) throw new Error('OpenAlex says the daily allowance for this connection is used up. Try again tomorrow, or add a free OpenAlex API key.');
  if (!res.ok) throw new Error(`OpenAlex returned an error (HTTP ${res.status}). Check the search words and try again.`);
  return res.json();
}

export interface SearchOptions {
  limit?: number;
  fromYear?: number;
  toYear?: number;
  abstractsOnly?: boolean;
  apiKey?: string;
  onProgress?: (got: number, total: number) => void;
}

/** Keyword search (supports AND, OR, NOT and "quoted phrases"). Returns OpenAlex's top matches. */
export async function searchWorks(query: string, o: SearchOptions = {}): Promise<{ records: RecordItem[]; total: number }> {
  const { limit = 200 } = o;
  const filters = [o.abstractsOnly !== false ? 'has_abstract:true' : '', o.fromYear ? `from_publication_date:${o.fromYear}-01-01` : '', o.toYear ? `to_publication_date:${o.toYear}-12-31` : ''].filter(Boolean).join(',');
  const out: RecordItem[] = [];
  let total = 0;
  for (let page = 1; out.length < limit; page++) {
    const r = await get('/works', { search: query, filter: filters, select: SELECT, per_page: String(Math.min(100, limit)), page: String(page) }, o.apiKey);
    total = r.meta.count;
    for (const w of r.results) if (out.length < limit && w.title) out.push(toRecord(w, out.length));
    o.onProgress?.(out.length, Math.min(limit, total));
    if (r.results.length < 100 || out.length >= total) break;
  }
  return { records: out, total };
}

/**
 * One page of search results (up to 200). `sort` lets OpenAlex order *all*
 * matches (e.g. newest or most cited first) instead of only the top hits.
 */
export async function searchPage(
  query: string,
  o: { page?: number; perPage?: number; sort?: 'relevance' | 'cited_by_count:desc' | 'publication_date:desc'; fromYear?: number; toYear?: number; apiKey?: string; idOffset?: number; fullText?: boolean } = {},
): Promise<{ records: RecordItem[]; total: number }> {
  // By default only papers whose title or abstract matches; full-text mentions are optional.
  const inTA = o.fullText ? '' : `title_and_abstract.search:${query.replace(/[,|:]/g, ' ')}`;
  const filters = [inTA, o.fromYear ? `from_publication_date:${o.fromYear}-01-01` : '', o.toYear ? `to_publication_date:${o.toYear}-12-31` : ''].filter(Boolean).join(',');
  const r = await get('/works', { search: query, filter: filters, select: SELECT, sort: o.sort && o.sort !== 'relevance' ? o.sort : '', per_page: String(o.perPage ?? 200), page: String(o.page ?? 1) }, o.apiKey);
  const off = o.idOffset ?? 0;
  return { records: r.results.filter((w) => w.title).map((w, i) => toRecord(w, off + i)), total: r.meta.count };
}

/** Adds citation counts and open-access status to records that have a DOI (50 per request). */
export async function addCitations(records: RecordItem[], o: { apiKey?: string; onProgress?: (done: number, total: number) => void } = {}): Promise<number> {
  const withDoi = records.filter((r) => r.doi);
  const byDoi = new Map(withDoi.map((r) => [r.doi!.toLowerCase(), r]));
  let found = 0;
  for (let i = 0; i < withDoi.length; i += 50) {
    const chunk = withDoi.slice(i, i + 50).map((r) => r.doi!.replace(/\|/g, ''));
    const r = await get('/works', { filter: `doi:${chunk.join('|')}`, select: SELECT, per_page: '50' }, o.apiKey);
    for (const w of r.results) {
      const rec = w.doi && byDoi.get(w.doi.replace(/^https?:\/\/doi\.org\//, '').toLowerCase());
      if (!rec) continue;
      const x = toRecord(w, rec.id);
      Object.assign(rec, { citedBy: x.citedBy, impact: x.impact, oa: x.oa, oaUrl: x.oaUrl, openalex: x.openalex });
      if (!rec.abstract && x.abstract) rec.abstract = x.abstract;
      found++;
    }
    o.onProgress?.(Math.min(i + 50, withDoi.length), withDoi.length);
  }
  return found;
}
