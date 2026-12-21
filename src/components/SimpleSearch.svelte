<script lang="ts">
  import { searchPage } from '../engine/openalex';
  import { MODELS } from '../engine/models';
  import { embedDocs, embedQuery } from '../embed';
  import { percentiles, perYear } from '../engine/impact';
  import { download } from '../engine/export';
  import type { RecordItem } from '../engine/parse';

  type Row = RecordItem & { perYear?: number; ai?: number; oaRank: number };
  type Sort = 'match' | 'mix' | 'cites' | 'perYear' | 'year';
  /** How OpenAlex orders the papers it sends. Newest and most-cited are sorted by OpenAlex over every match. */
  type Source = 'relevance' | 'cited_by_count:desc' | 'publication_date:desc';
  const PAGE = 200;
  /** A new search loads 3 pages (600 papers) so niche papers are not cut off. */
  const FIRST_PAGES = 3;

  const SORTS: { id: Sort; label: string }[] = [
    { id: 'mix', label: 'Best match + citations/year' },
    { id: 'match', label: 'Best match (AI)' },
    { id: 'perYear', label: 'Citations per year' },
    { id: 'cites', label: 'Most cited (all matches)' },
    { id: 'year', label: 'Newest (all matches)' },
  ];
  const sourceFor = (s: Sort): Source => (s === 'cites' ? 'cited_by_count:desc' : s === 'year' ? 'publication_date:desc' : 'relevance');
  // MiniLM: the smallest, fastest model, so ranking hundreds of abstracts stays quick on laptops and phones.
  const model = MODELS.find((m) => m.id === 'minilm') ?? MODELS[0];
  const key = (typeof localStorage !== 'undefined' && localStorage.getItem('screener:openalex-key')) || '';

  let topic = $state('');
  let fromYear = $state('');
  let toYear = $state('');
  let fullText = $state(false);
  let sort = $state<Sort>('mix');
  let source = $state<Source>('relevance');
  let rows = $state<Row[]>([]);
  let total = $state(0);
  let pages = 0;
  let searched = $state('');
  let find = $state('');
  let perPage = $state(20);
  let pageNo = $state(1);
  let busy = $state(false);
  let aiStatus = $state('');
  let error = $state('');
  let run = 0;

  const thisYear = new Date().getFullYear();

  const sorted = $derived.by(() => {
    const r = [...rows];
    const haveAi = r.some((x) => x.ai != null);
    const match = (x: Row) => (haveAi ? (x.ai ?? -1) : -x.oaRank);
    if (sort === 'match') return r.sort((a, b) => match(b) - match(a));
    if (sort === 'cites') return r.sort((a, b) => (b.citedBy ?? 0) - (a.citedBy ?? 0));
    if (sort === 'perYear') return r.sort((a, b) => (b.perYear ?? 0) - (a.perYear ?? 0));
    if (sort === 'year') return r.sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || a.oaRank - b.oaRank);
    // mix: 70% relevance percentile, 30% citations-per-year percentile
    const rel = percentiles(r.map(match));
    const imp = percentiles(r.map((x) => Math.log1p(x.perYear ?? 0)));
    const score = new Map(r.map((x, i) => [x.id, 0.7 * rel[i] + 0.3 * imp[i]]));
    return r.sort((a, b) => score.get(b.id)! - score.get(a.id)!);
  });
  const shown = $derived.by(() => {
    const f = find.trim().toLowerCase();
    const list = sorted.map((r, i) => ({ r, n: i + 1 }));
    return f ? list.filter(({ r }) => `${r.title} ${r.authors || ''} ${r.journal || ''}`.toLowerCase().includes(f)) : list;
  });

  const pageCount = $derived(Math.max(1, Math.ceil(shown.length / perPage)));
  const pageRows = $derived(shown.slice((pageNo - 1) * perPage, pageNo * perPage));
  /** Page numbers to show: first, last, and two either side of the current page. */
  const pageList = $derived.by(() => {
    const out: (number | '…')[] = [];
    for (let i = 1; i <= pageCount; i++) {
      if (i === 1 || i === pageCount || Math.abs(i - pageNo) <= 2) out.push(i);
      else if (out[out.length - 1] !== '…') out.push('…');
    }
    return out;
  });
  // Back to page 1 whenever the list itself changes.
  $effect(() => { void sort; void find; void perPage; void searched; void source; pageNo = 1; });
  function goPage(n: number) { pageNo = Math.min(Math.max(1, n), pageCount); document.querySelector('.tablewrap')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  async function load(q: string, src: Source, append: boolean) {
    const my = append ? run : ++run;
    busy = true;
    error = '';
    if (!append) aiStatus = '';
    try {
      const off = append ? rows.length : 0;
      const got: Row[] = [];
      if (!append) { searched = q; source = src; }
      let page = append ? pages : 0;
      for (let k = 0; k < (append ? 1 : FIRST_PAGES); k++) {
        page++;
        const res = await searchPage(q, { page, perPage: PAGE, sort: src, fromYear: Number(fromYear) || undefined, toYear: Number(toYear) || undefined, apiKey: key || undefined, idOffset: off + got.length, fullText });
        if (my !== run) return;
        got.push(...res.records.map((r, i) => ({ ...r, perYear: perYear(r, thisYear), oaRank: off + got.length + i })));
        total = res.total;
        rows = append ? [...rows, ...got] : [...got];
        if (append) break;
        if (off + got.length >= res.total || res.records.length < PAGE) break;
      }
      pages = page;
      source = src;
      searched = q;
    } catch (err) {
      if (my === run) error = (err as Error).message;
      return;
    } finally {
      if (my === run) busy = false;
    }
    rank(q, my);
  }

  function search(e?: Event) {
    e?.preventDefault();
    const q = topic.trim();
    if (q && !busy) { find = ''; load(q, sourceFor(sort), false); }
  }
  /** Newest and most-cited ask OpenAlex to sort every match; the others re-order the papers already loaded. */
  function setSort(s: Sort) {
    sort = s;
    if (searched && sourceFor(s) !== source) load(searched, sourceFor(s), false);
  }
  const more = () => load(searched, source, true);

  /** Re-rank the results by meaning with a small Hugging Face model, in the browser. */
  async function rank(q: string, my: number) {
    const todo = rows.filter((r) => r.ai == null);
    if (!todo.length) return;
    aiStatus = 'Loading the AI model…';
    try {
      const texts = todo.map((r) => `${r.title}. ${(r.abstract || '').slice(0, 1000)}`);
      const docs = await embedDocs(model, texts, (phase, f) => {
        if (my === run) aiStatus = phase === 'download' ? `Downloading the AI model (${Math.round(f * 100)}%)…` : `AI is reading the abstracts (${Math.round(f * 100)}%)…`;
      });
      const qv = await embedQuery(model, q);
      if (my !== run) return;
      const sims = docs.map((d) => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * qv[i]; return s; });
      const sim = new Map(todo.map((r, i) => [r.id, sims[i]]));
      rows = rows.map((r) => (sim.has(r.id) ? { ...r, ai: sim.get(r.id) } : r));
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
    const lines = shown.map(({ r }) => r).map((r, i) => [i + 1, r.title, r.authors, r.journal, r.year, r.citedBy, r.perYear?.toFixed(2), r.doi, r.openalex].map(esc).join(','));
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
      <label>To year <input type="number" min="1900" max={thisYear} bind:value={toYear} placeholder="any" /></label>
      <label title="By default the topic must appear in the title or abstract"><input type="checkbox" bind:checked={fullText} /> Also papers that only mention it in the full text</label>
    </div>
  </form>

  {#if error}<p class="card err" role="alert">{error}</p>{/if}

  {#if rows.length}
    <div class="resbar">
      <p class="small"><b>{total.toLocaleString()}</b> papers in OpenAlex mention <b>{searched}</b> in the {fullText ? 'title, abstract or full text' : 'title or abstract'}. Showing {rows.length.toLocaleString()}{#if source === 'relevance'}{rows.length < total ? ', the best keyword matches,' : ' (all of them),'} ranked by AI{:else if source === 'publication_date:desc'}, newest first across all matches{:else}, most cited first across all matches{/if}.{#if aiStatus}<span class="ai"> {aiStatus}</span>{/if}</p>
      <div class="resbar-r">
        <label class="small">Sort by <select value={sort} onchange={(e) => setSort((e.currentTarget as HTMLSelectElement).value as Sort)}>{#each SORTS as s}<option value={s.id}>{s.label}</option>{/each}</select></label>
        <input class="find" type="search" bind:value={find} placeholder="Find in results (title, author)" aria-label="Find in results" />
        <button class="btn small" type="button" onclick={exportCsv}>Download CSV</button>
      </div>
    </div>
    <div class="card tablewrap">
      <table>
        <thead>
          <tr>
            <th class="n">#</th>
            <th>Paper</th>
            <th class="num"><button type="button" onclick={() => setSort('year')}>Year</button></th>
            <th class="num"><button type="button" onclick={() => setSort('cites')}>Citations</button></th>
            <th class="num"><button type="button" onclick={() => setSort('perYear')} title="Citations divided by years since publication">Citations / year</button></th>
          </tr>
        </thead>
        <tbody>
          {#each pageRows as { r, n } (r.id)}
            <tr>
              <td class="n muted">{n}</td>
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
      {#if find && !shown.length}<p class="small muted empty">None of the {rows.length} loaded papers match "{find}". Load more papers, or narrow the years.</p>{/if}
    </div>
    <nav class="pager" aria-label="Result pages">
      <button class="btn small" type="button" onclick={() => goPage(pageNo - 1)} disabled={pageNo === 1}>‹ Previous</button>
      {#each pageList as n, i (i)}
        {#if n === '…'}<span class="muted">…</span>{:else}<button class={["btn small", { current: n === pageNo }]} type="button" aria-current={n === pageNo ? 'page' : undefined} onclick={() => goPage(n)}>{n}</button>{/if}
      {/each}
      <button class="btn small" type="button" onclick={() => goPage(pageNo + 1)} disabled={pageNo === pageCount}>Next ›</button>
      <label class="small muted">Per page <select bind:value={perPage}><option value={10}>10</option><option value={20}>20</option><option value={50}>50</option></select></label>
    </nav>
    {#if rows.length < total && pageNo === pageCount}
      <div class="morebar"><button class="btn" type="button" onclick={more} disabled={busy}>{busy ? 'Loading…' : `Load ${Math.min(PAGE, total - rows.length)} more papers`}</button>
      {#if sort === 'perYear' || sort === 'match' || sort === 'mix'}<span class="small muted">Sorting applies to the {rows.length} papers loaded.</span>{/if}</div>
    {/if}
    <p class="small muted foot">
      <b>Citations / year</b> = citations ÷ years since publication, counting the publication year (a {thisYear - 4} paper with 50 citations scores 10). It lets new and old papers be compared fairly. It is a per-paper measure, not the m-index, which is an author-level metric (an author's h-index ÷ years since their first paper).
      <br /><b>How complete is this?</b> OpenAlex indexes about 250 million works, including most journal articles with a DOI. By default a paper must mention your topic in its title or abstract; tick the full-text box to widen it. "Best match" loads the top {PAGE * FIRST_PAGES} keyword matches (more with Load more) and the AI re-ranks them; "Newest" and "Most cited" are sorted by OpenAlex over every match. Very new papers can take a few weeks to appear, and papers without a DOI or abstract are covered less well.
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
  .opts input[type='number'] { width: 5.5rem; }
  .err { padding: 0.8rem 1rem; background: var(--warn-bg); color: var(--warn-ink); }
  .resbar { display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; flex-wrap: wrap; }
  .resbar p { margin: 0; }
  .resbar-r { display: flex; gap: 0.6rem; align-items: center; }
  .resbar-r label { display: flex; align-items: center; gap: 0.4rem; margin: 0; }
  .ai { color: var(--accent); }
  .find { padding: 0.3rem 0.5rem; border: 1px solid var(--line); border-radius: var(--radius); font-size: 0.85rem; width: 15rem; }
  .pager { display: flex; gap: 0.3rem; align-items: center; justify-content: center; flex-wrap: wrap; }
  .pager label { display: flex; align-items: center; gap: 0.3rem; margin-left: 0.8rem; }
  .pager .current { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  .morebar { display: flex; gap: 0.8rem; align-items: center; justify-content: center; }
  .empty { padding: 0.8rem; margin: 0; }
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
