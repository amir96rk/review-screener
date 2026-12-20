<script lang="ts">
  import { app, engine, loadText, loadDemo, prepare, runSearch, lookupCitations, applyImpact, saveKey, DEMO } from '../state.svelte';
  import { MODELS } from '../engine/models';

  let dragging = $state(false);
  async function onFiles(files: FileList | null | undefined) {
    const f = files?.[0];
    if (!f) return;
    if (f.size > 60 * 1024 * 1024) { app.error = 'That file is over 60 MB. Please split it into smaller exports.'; return; }
    loadText(f.name, await f.text());
  }
  const changed = $derived(app.ready && app.preparedWith !== app.modelId);
  const screened = $derived((app.v, engine.screener?.counts.screened ?? 0));
  const doiCount = $derived(app.records.filter((r) => r.doi).length);
</script>

<section class="card panel" aria-labelledby="s1">
  <h2 id="s1"><span class="num">1</span> Find or load articles</h2>
  <div class="tabs" role="tablist">
    <button role="tab" type="button" aria-selected={app.source === 'search'} onclick={() => (app.source = 'search')}>Search OpenAlex</button>
    <button role="tab" type="button" aria-selected={app.source === 'file'} onclick={() => (app.source = 'file')}>Upload a file</button>
  </div>
  {#if app.source === 'search'}
    <form class="search" onsubmit={(e) => { e.preventDefault(); runSearch(); }}>
      <label class="field"><span>Search words <span class="muted small">(AND, OR, NOT and "phrases" work)</span></span>
        <input type="search" bind:value={app.search.query} placeholder='e.g. telehealth AND hypertension AND "blood pressure"' required />
      </label>
      <div class="row">
        <label class="field"><span>From year</span><input type="number" min="1900" max="2100" bind:value={app.search.fromYear} placeholder="any" /></label>
        <label class="field"><span>To year</span><input type="number" min="1900" max="2100" bind:value={app.search.toYear} placeholder="any" /></label>
        <label class="field"><span>Articles</span><select bind:value={app.search.limit}><option value={100}>100</option><option value={200}>200</option><option value={500}>500</option></select></label>
      </div>
      <label class="check small"><input type="checkbox" bind:checked={app.search.abstractsOnly} /> Only articles with an abstract</label>
      <button class="btn" type="submit" disabled={app.busy || !app.search.query.trim()}>Search</button>
      <p class="small muted">Searches about 250 million works in <a href="https://openalex.org" rel="noopener">OpenAlex</a>, open access and paywalled alike, with citation counts. OpenAlex returns its best keyword matches; this tool then re-ranks them by meaning.</p>
    </form>
  {:else}
  <label class={["drop", { dragging }]} ondragover={(e) => { e.preventDefault(); dragging = true; }} ondragleave={() => (dragging = false)} ondrop={(e) => { e.preventDefault(); dragging = false; onFiles(e.dataTransfer?.files); }}>
    <input type="file" accept=".csv,.tsv,.txt,.ris,.nbib" class="visually-hidden" onchange={(e) => onFiles((e.currentTarget as HTMLInputElement).files)} />
    <b>Choose a file</b> or drop it here
    <span class="small muted">RIS (Zotero, EndNote, Rayyan, Covidence), PubMed .nbib/.txt, or CSV with title and abstract columns</span>
  </label>
  <p class="small muted or">or <button class="linkish" type="button" onclick={loadDemo} disabled={app.busy}>try a real published review</button> (2,019 records, CC0)</p>
  {/if}

  {#if app.records.length}
    <div class="note">
      <b>{app.fileName}</b><br />
      {app.records.length.toLocaleString()} records{#if app.search.total && app.fileName.startsWith('OpenAlex')}{' '}(top matches of {app.search.total.toLocaleString()}){/if}{#if app.duplicates}, <span title="Same DOI or title">{app.duplicates} possible duplicates</span>{/if}.
      {#if app.isDemo}<br /><span class="small">From <a href={DEMO.doi} rel="noopener">Nagtegaal et al. (2019)</a> via the open SYNERGY dataset.</span>{/if}
    </div>
    {#if app.fileLabels}
      <fieldset class="labels">
        <legend class="small">This file already has {app.fileLabels.toLocaleString()} include/exclude decisions. Use them as…</legend>
        <label><input type="radio" bind:group={app.labelUse} value="truth" disabled={app.ready} /> Hidden answers, to practise and to test the model (Simulate)</label>
        <label><input type="radio" bind:group={app.labelUse} value="decisions" disabled={app.ready} /> My earlier decisions, to continue screening</label>
      </fieldset>
    {/if}
  {/if}
</section>

<section class={["card panel", { off: !app.records.length }]} aria-labelledby="s2">
  <h2 id="s2"><span class="num">2</span> Describe your review</h2>
  <label class="field">
    <span>Review question or inclusion criteria <span class="muted small">(optional, but it gives a better start)</span></span>
    <textarea rows="4" bind:value={app.question} placeholder="e.g. Effects of telehealth interventions on blood pressure control in adults with hypertension"></textarea>
  </label>
  <label class="field">
    <span>Model</span>
    <select bind:value={app.modelId}>
      {#each MODELS as m}<option value={m.id}>Hugging Face: {m.label}, {m.sizeMB} MB</option>{/each}
      <option value="tfidf">TF-IDF word counts (no download, classic baseline)</option>
    </select>
  </label>
  <p class="small muted">{app.modelId === 'tfidf' ? 'Compares records by the words and two-word phrases they share. Fast and transparent, but misses synonyms.' : MODELS.find((m) => m.id === app.modelId)?.note + ' Downloaded once from Hugging Face; your records stay on this device.'}</p>
  <div class="cite">
    <span class="field-title">Citation impact in the order</span>
    {#if app.hasCitations}
      <input type="range" min="0" max="0.6" step="0.05" bind:value={app.impactWeight} oninput={applyImpact} aria-label="Weight of citation impact" />
      <p class="small muted">{app.impactWeight === 0 ? 'Off: ordered by relevance only.' : `${Math.round((1 - app.impactWeight) * 100)}% relevance + ${Math.round(app.impactWeight * 100)}% citation impact.`} Impact compares each paper with others of the same field and year, so new papers are not buried.</p>
      {#if app.impactWeight > 0.3}<p class="small note warn">A high weight can hide new or less-cited but relevant studies. For a systematic review, still screen until your stopping rule is met.</p>{/if}
    {:else if app.records.length && doiCount}
      <button class="btn small" type="button" onclick={lookupCitations} disabled={app.busy}>Look up citation counts ({doiCount.toLocaleString()} DOIs)</button>
    {:else}
      <p class="small muted">Available for OpenAlex searches, or for files with DOIs or a "Cited by" column.</p>
    {/if}
  </div>
  <button class="btn primary wide" type="button" disabled={!app.records.length || app.busy} onclick={prepare}>
    {app.ready ? (changed ? 'Switch model' : 'Update question') : 'Start screening'}
  </button>
  {#if app.ready && screened}<p class="small muted">Your {screened} decisions are kept when you switch model or edit the question.</p>{/if}
</section>

{#if app.busy}
  <div class="card panel busy" role="status" aria-live="polite">
    <p class="small">{app.status}</p>
    {#if app.frac > 0}<div class="bar"><i style:width={`${Math.round(app.frac * 100)}%`}></i></div>{/if}
  </div>
{/if}
{#if app.error}<p class="note warn" role="alert">{app.error}</p>{/if}

<details class="small key">
  <summary>OpenAlex API key (optional)</summary>
  <p class="muted">Searching works without a key. If you hit the daily limit, get a <a href="https://help.openalex.org/api/authentication/" rel="noopener">free OpenAlex key</a> and paste it here. It is saved only in this browser.</p>
  <input type="text" bind:value={app.openalexKey} onchange={saveKey} placeholder="OpenAlex API key" autocomplete="off" spellcheck="false" />
</details>

<style>
  .panel { padding: 1rem; display: flex; flex-direction: column; gap: 0.6rem; }
  .panel.off { opacity: 0.55; pointer-events: none; }
  h2 { font-size: 1rem; display: flex; align-items: center; gap: 0.5rem; }
  .num { display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: var(--accent); color: #fff; font-size: 0.8rem; }
  .drop { display: flex; flex-direction: column; gap: 0.2rem; align-items: center; text-align: center; padding: 1rem; border: 2px dashed var(--line); border-radius: var(--radius); cursor: pointer; background: var(--bg-soft); }
  .drop:hover, .drop.dragging { border-color: var(--accent); background: var(--accent-soft); }
  .drop:focus-within { outline: 3px solid var(--gold); }
  .or { margin: 0; text-align: center; }
  .field { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.88rem; font-weight: 500; }
  .labels { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.85rem; }
  .labels legend { margin-bottom: 0.3rem; }
  .labels label { display: flex; gap: 0.4rem; align-items: flex-start; }
  .tabs { display: flex; gap: 0.25rem; background: var(--bg-sunk); padding: 0.2rem; border-radius: var(--radius); }
  .tabs button { flex: 1; border: 0; background: transparent; padding: 0.35rem; border-radius: 6px; cursor: pointer; font-size: 0.88rem; color: var(--muted); }
  .tabs button[aria-selected='true'] { background: var(--bg); color: var(--ink); font-weight: 600; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
  .search { display: flex; flex-direction: column; gap: 0.5rem; }
  .search p { margin: 0; }
  .row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0.4rem; }
  .check { display: flex; gap: 0.4rem; align-items: center; }
  .cite { display: flex; flex-direction: column; gap: 0.3rem; }
  .field-title { font-size: 0.88rem; font-weight: 500; }
  .key { padding: 0 0.25rem; }
  .key summary { cursor: pointer; color: var(--muted); }
  .key p { margin: 0.4rem 0; }
  .wide { justify-content: center; padding: 0.55rem; }
  .busy p { margin: 0 0 0.4rem; }
  .panel p { margin: 0; }
</style>
