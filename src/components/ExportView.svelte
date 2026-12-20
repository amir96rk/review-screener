<script lang="ts">
  import { app, engine } from '../state.svelte';
  import { toCSV, toRIS, download } from '../engine/export';
  import { perYear } from '../engine/impact';

  const s = $derived((app.v, engine.screener!));
  const counts = $derived((app.v, s.counts));
  const top = $derived((app.v, s.ranking(25)));
  const base = $derived(app.isDemo ? 'nagtegaal-2019' : (app.fileName.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').slice(0, 40) || 'records'));
  const date = new Date().toISOString().slice(0, 10);
</script>

<section class="card ex">
  <h2>Export</h2>
  <p>{counts.included} relevant, {counts.excluded} irrelevant, {(counts.total - counts.screened).toLocaleString()} not screened yet.</p>
  <div class="btns">
    <button class="btn primary" type="button" onclick={() => download(`${base}-screening-${date}.csv`, toCSV(app.records, s), 'text/csv;charset=utf-8')}>All records + decisions (CSV)</button>
    <button class="btn" type="button" disabled={!counts.included} onclick={() => download(`${base}-relevant-${date}.ris`, toRIS(app.records, s, 'include'), 'application/x-research-info-systems')}>Relevant records (RIS)</button>
    <button class="btn" type="button" onclick={() => download(`${base}-all-${date}.ris`, toRIS(app.records, s, 'all'), 'application/x-research-info-systems')}>All records (RIS)</button>
  </div>
  <p class="small muted">RIS files open in Zotero, EndNote, Mendeley, Rayyan and Covidence. To continue later, upload the CSV again and choose “My earlier decisions”. Decisions are also kept in this browser.</p>
</section>

{#if top.length}
  <section class="card ex">
    <h2>Top unscreened records</h2>
    <table class="data">
      <thead><tr><th>#</th><th>Title</th><th class="num">Year</th>{#if app.hasCitations}<th class="num">Cited by</th><th class="num">Per year</th>{/if}<th class="num">Relevance</th></tr></thead>
      <tbody>
        {#each top.map((id) => [id, app.records[id]] as const) as [id, r], i}
          <tr>
            <td class="num">{i + 1}</td>
            <td>{#if r.doi}<a href={`https://doi.org/${r.doi}`} target="_blank" rel="noopener">{r.title}</a>{:else}{r.title}{/if}{#if r.oa} <span class="pill inc">OA</span>{/if}</td>
            <td class="num">{r.year ?? ''}</td>
            {#if app.hasCitations}<td class="num">{r.citedBy?.toLocaleString() ?? ''}</td><td class="num">{perYear(r)?.toFixed(1) ?? ''}</td>{/if}
            <td class="num">{Number.isNaN(s.relevance(id)) ? '–' : `${Math.round(s.relevance(id) * 100)}%`}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}

<style>
  .ex { padding: 1.2rem 1.3rem; display: flex; flex-direction: column; gap: 0.7rem; margin-bottom: 1rem; }
  .ex h2 { font-size: 1.15rem; }
  .ex p { margin: 0; }
  .btns { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
