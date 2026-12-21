<script lang="ts">
  import { searchWorks } from '../engine/openalex';
  import { MODELS } from '../engine/models';
  import { embedDocs, embedQuery } from '../embed';
  import { percentiles, perYear } from '../engine/impact';
  import { download } from '../engine/export';
  import type { RecordItem } from '../engine/parse';

  type Row = RecordItem & { perYear?: number; ai?: number; oaRank: number };
  type Sort = 'match' | 'mix' | 'cites' | 'perYear' | 'year';

  const SORTS: { id: Sort; label: string }[] = [
    { id: 'match', label: 'Best match (AI)' },
    { id: 'mix', label: 'Best match + citations/year' },
    { id: 'perYear', label: 'Citations per year' },
    { id: 'cites', label: 'Total citations' },
    { id: 'year', label: 'Newest first' },
  ];
  const model = MODELS.find((m) => m.id === 'bge-small') ?? MODELS[0];
  const key = (typeof localStorage !== 'undefined' && localStorage.getItem('screener:openalex-key')) || '';

  let topic = $state('');
  let fromYear = $state('');
  let limit = $state(100);
  let sort = $state<Sort>('mix');
  let rows = $state<Row[]>([]);
  let total = $state(0);
  let searched = $state('');
  let busy = $state(false);
  let aiStatus = $state('');
  let error = $state('');
  let run = 0;

  const thisYear = new Date().getFullYear();

  const sorted = $derived.by(() => {
    const r = [...rows];
    const haveAi = r.some((x) => x.ai != null);
    const match = (x: Row) => (haveAi ? (x.ai ?? 0) : -x.oaRank);
    if (sort === 'match') return r.sort((a, b) => match(b) - match(a));
    if (sort === 'cites') return r.sort((a, b) => (b.citedBy ?? 0) - (a.citedBy ?? 0));
    if (sort === 'perYear') return r.sort((a, b) => (b.perYear ?? 0) - (a.perYear ?? 0));
    if (sort === 'year') return r.sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || (b.citedBy ?? 0) - (a.citedBy ?? 0));
    // mix: 70% relevance percentile, 30% citations-per-year percentile
    const rel = percentiles(r.map(match));
    const imp = percentiles(r.map((x) => Math.log1p(x.perYear ?? 0)));
    const score = new Map(r.map((x, i) => [x.id, 0.7 * rel[i] + 0.3 * imp[i]]));
    return r.sort((a, b) => score.get(b.id)! - score.get(a.id)!);
  });

  async function search(e?: Event) {
    e?.preventDefault();
    const q = topic.trim();
    if (!q || busy) return;
    const my = ++run;
    busy = true;
    error = '';
    aiStatus = '';
    try {
      const fy = Number(fromYear) || undefined;
      const res = await searchWorks(q, { limit, fromYear: fy, abstractsOnly: false, apiKey: key || undefined });
      if (my !== run) return;
      rows = res.records.map((r, i) => ({ ...r, perYear: perYear(r, thisYear), oaRank: i }));
      total = res.total;
      searched = q;
    } catch (err) {
      error = (err as Error).message;
      busy = false;
      return;
    }
    busy = false;
    rank(q, my);
  }

  /** Re-rank the results by meaning with a small Hugging Face model, in the browser. */
  async function rank(q: string, my: number) {
    if (!rows.length) return;
    aiStatus = 'Loading the AI model…';
    try {
      const texts = rows.map((r) => `${r.title}. ${r.abstract || ''}`);
      const docs = await embedDocs(model, texts, (phase, f) => {
        if (my === run) aiStatus = phase === 'download' ? `Downloading the AI model (${Math.round(f * 100)}%)…` : `AI is reading the abstracts (${Math.round(f * 100)}%)…`;
      });
      const qv = await embedQuery(model, q);
      if (my !== run) return;
      const sims = docs.map((d) => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * qv[i]; return s; });
      rows = rows.map((r, i) => ({ ...r, ai: sims[i] }));
      aiStatus = '';
    } catch {
      if (my === run) aiStatus = 'The AI model could not load in this browser, so "Best match" uses OpenAlex\'s own order.';
    }
  }

  const link = (r: Row) => (r.doi ? `https://doi.org/${r.doi}` : r.openalex);
  const fmt = (n?: number) => (n == null ? '–' : n >= 10 ? Math.round(n).toLocaleString() : n.toFixed(1));

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['rank', 'title', 'authors', 'journal', 'year', 'citations', 'citations_per_year', 'doi', 'openalex_id'];
    const lines = sorted.map((r, i) => [i + 1, r.title, r.authors, r.journal, r.year, r.citedBy, r.perYear?.toFixed(2), r.doi, r.openalex].map(esc).join(','));
    download(`papers-${searched.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.csv`, [head.join(','), ...lines].join('\n'), 'text/csv');
  }
</script>

<section class="wrap">
  <form class="card box" onsubmit={search}>
    <h1>Find the key papers on any topic</h1>
    <p class="muted">Type a topic. You get papers with their year, citations and citations per year, ranked by an AI model.</p>
    <div class="row">
      <input class="topic" type="search" bind:value={topic} placeholder="e.g. telehealth for hypertension" aria-label="Topic" required />
      <button class="btn primary big" type="submit" disabled={busy || !topic.trim()}>{busy ? 'Searching…' : 'Search'}</button>
    </div>
    <div class="opts small muted">
      <label>From year <input type="number" min="1900" max={thisYear} bind:value={fromYear} placeholder="any" /></label>
      <label>Papers <select bind:value={limit}><option value={50}>50</option><option value={100}>100</option><option value={200}>200</option></select></label>
    </div>
  </form>

  {#if error}<p class="card err" role="alert">{error}</p>{/if}

  {#if rows.length}
    <div class="resbar">
      <p class="small muted">{rows.length} of {total.toLocaleString()} papers for <b>{searched}</b>{#if aiStatus}<span class="ai"> · {aiStatus}</span>{/if}</p>
      <div class="resbar-r">
        <label class="small">Sort by <select bind:value={sort}>{#each SORTS as s}<option value={s.id}>{s.label}</option>{/each}</select></label>
        <button class="btn small" type="button" onclick={exportCsv}>Download CSV</button>
      </div>
    </div>
    <div class="card tablewrap">
      <table>
        <thead>
          <tr>
            <th class="n">#</th>
            <th>Paper</th>
            <th class="num"><button type="button" onclick={() => (sort = 'year')}>Year</button></th>
            <th class="num"><button type="button" onclick={() => (sort = 'cites')}>Citations</button></th>
            <th class="num"><button type="button" onclick={() => (sort = 'perYear')} title="Citations divided by years since publication">Citations / year</button></th>
          </tr>
        </thead>
        <tbody>
          {#each sorted as r, i (r.id)}
            <tr>
              <td class="n muted">{i + 1}</td>
              <td>
                <a href={link(r)} target="_blank" rel="noopener">{r.title}</a>
                {#if r.authors || r.journal}<div class="meta small muted">{[r.authors, r.journal].filter(Boolean).join(' · ')}</div>{/if}
              </td>
              <td class="num">{r.year || '–'}</td>
              <td class="num">{r.citedBy == null ? "–" : r.citedBy.toLocaleString()}</td>
              <td class="num strong">{fmt(r.perYear)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="small muted foot">
      <b>Citations / year</b> = citations ÷ years since publication, counting the publication year (a {thisYear - 4} paper with 50 citations scores 10). It lets new and old papers be compared fairly. It is a per-paper measure, not the m-index, which is an author-level metric (an author's h-index ÷ years since their first paper).
      Citation counts come from <a href="https://openalex.org" rel="noopener">OpenAlex</a> and are usually lower than Google Scholar's.
    </p>
  {:else if !busy && !error}
    <p class="small muted hint">Papers and citation counts come from OpenAlex (about 250 million works). "Best match" uses the Hugging Face model {model.source}, which runs in your browser.</p>
  {/if}
</section>

<style>
  .wrap { max-width: 1100px; margin: 0 auto; padding: 1.2rem; display: flex; flex-direction: column; gap: 0.8rem; }
  .box { padding: 1.4rem 1.6rem; }
  .box h1 { font-size: 1.45rem; margin: 0 0 0.3rem; }
  .box p { margin: 0 0 0.9rem; }
  .row { display: flex; gap: 0.5rem; }
  .topic { flex: 1; font-size: 1.05rem; padding: 0.6rem 0.8rem; border: 1px solid #b8c2ca; border-radius: var(--radius); min-width: 0; }
  .topic:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  .big { font-size: 1rem; padding: 0.55rem 1.2rem; }
  .opts { display: flex; gap: 1.2rem; margin-top: 0.6rem; flex-wrap: wrap; }
  .opts label { display: flex; align-items: center; gap: 0.4rem; }
  .opts input { width: 5.5rem; }
  .err { padding: 0.8rem 1rem; background: var(--warn-bg); color: var(--warn-ink); }
  .resbar { display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; flex-wrap: wrap; }
  .resbar p { margin: 0; }
  .resbar-r { display: flex; gap: 0.6rem; align-items: center; }
  .resbar-r label { display: flex; align-items: center; gap: 0.4rem; margin: 0; }
  .ai { color: var(--accent); }
  .tablewrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
  th, td { padding: 0.55rem 0.7rem; border-bottom: 1px solid var(--line); vertical-align: top; text-align: left; }
  th { background: var(--bg-soft); font-weight: 600; white-space: nowrap; position: sticky; top: 0; }
  th button { all: unset; cursor: pointer; text-decoration: underline dotted; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  th.num { text-align: right; }
  .n { width: 2.2rem; text-align: right; }
  .strong { font-weight: 600; }
  td a { color: var(--ink); font-weight: 500; text-decoration: none; }
  td a:hover { text-decoration: underline; color: var(--accent); }
  .meta { margin-top: 0.15rem; }
  .foot, .hint { margin: 0; }
  @media (max-width: 600px) { .row { flex-direction: column; } .meta { display: none; } }
</style>
