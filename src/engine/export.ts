/** Exports: a CSV of every record with your decisions, and RIS files for reference managers. */
import type { RecordItem } from './parse';
import type { Screener } from './screener';

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
};

export function toCSV(records: RecordItem[], s: Screener): string {
  const order = new Map(s.history.map((id, i) => [id, i + 1]));
  const rank = new Map(s.ranking().map((id, i) => [id, i + 1]));
  const head = ['record_id', 'decision', 'screening_order', 'rank_if_unscreened', 'relevance', 'title', 'abstract', 'authors', 'year', 'journal', 'doi', 'cited_by', 'open_access', 'openalex_id'];
  const rows = records.map((r) => {
    const l = s.labels.get(r.id);
    const rel = s.relevance(r.id);
    return [r.id + 1, l === 1 ? 'include' : l === 0 ? 'exclude' : '', order.get(r.id) ?? '', rank.get(r.id) ?? '', Number.isNaN(rel) ? '' : rel.toFixed(4), r.title, r.abstract, r.authors, r.year, r.journal, r.doi, r.citedBy, r.oa == null ? '' : r.oa ? 'yes' : 'no', r.openalex];
  });
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export function toRIS(records: RecordItem[], s: Screener, which: 'include' | 'all'): string {
  const out: string[] = [];
  for (const r of records) {
    const l = s.labels.get(r.id);
    if (which === 'include' && l !== 1) continue;
    out.push('TY  - JOUR');
    if (r.title) out.push(`TI  - ${r.title}`);
    for (const a of (r.authors || '').split(';').map((x) => x.trim()).filter((x) => x && x !== 'et al.')) out.push(`AU  - ${a}`);
    if (r.year) out.push(`PY  - ${r.year}`);
    if (r.journal) out.push(`JO  - ${r.journal}`);
    if (r.doi) out.push(`DO  - ${r.doi}`);
    if (r.abstract) out.push(`AB  - ${r.abstract.replace(/\s+/g, ' ')}`);
    if (l != null) out.push(`KW  - screener:${l ? 'include' : 'exclude'}`);
    out.push('ER  - ', '');
  }
  return out.join('\r\n');
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
