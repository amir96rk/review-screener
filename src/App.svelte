<script lang="ts">
  import { app } from './state.svelte';
  import Setup from './components/Setup.svelte';
  import ScreenView from './components/ScreenView.svelte';
  import SimulateView from './components/SimulateView.svelte';
  import ExportView from './components/ExportView.svelte';
  import About from './components/About.svelte';
  import SimpleSearch from './components/SimpleSearch.svelte';

  const AUTHOR = {
    name: 'Amirreza Kalantari',
    site: 'https://amirrezakalantari.dev',
    email: 'amirk@sc.edu',
    linkedin: 'https://www.linkedin.com/in/amirreza-kalantari/',
    github: 'https://github.com/amir96rk/review-screener',
  };
  let showAbout = $state(false);
  /** The simple topic search is the front page; the full screening workflow is one click away. */
  let advanced = $state(location.hash === '#screen');
  function setMode(a: boolean) { advanced = a; history.replaceState(null, '', a ? '#screen' : location.pathname); }
  const tabs = [
    { id: 'screen', label: 'Screen' },
    { id: 'simulate', label: 'Simulate' },
    { id: 'export', label: 'Export' },
  ] as const;
</script>

<header class="top">
  <a class="brand" href={import.meta.env.BASE_URL} aria-label="Review Screener home">
    <img src={`${import.meta.env.BASE_URL}favicon.svg`} width="30" height="30" alt="" />
    <span><b>Review Screener</b><small>Find key papers by relevance and citations</small></span>
  </a>
  <nav>
    <button class="btn ghost small light" type="button" onclick={() => setMode(!advanced)}>{advanced ? 'Simple search' : 'Screening tool'}</button>
    <a class="byline" href={AUTHOR.site} rel="author">by {AUTHOR.name}</a>
    <button class="btn ghost small light" type="button" onclick={() => (showAbout = !showAbout)} aria-expanded={showAbout}>How it works</button>
    <a class="btn ghost small light" href={AUTHOR.github} rel="noopener">GitHub</a>
  </nav>
</header>

{#if showAbout}<About author={AUTHOR} onclose={() => (showAbout = false)} />{/if}

{#if !advanced}
<SimpleSearch />
{:else}
<main class="layout">
  <aside class="left"><Setup /></aside>
  <section class="right">
    {#if app.ready}
      <div class="tabs" role="tablist" aria-label="Views">
        {#each tabs as t}
          <button role="tab" type="button" aria-selected={app.tab === t.id} onclick={() => (app.tab = t.id)}>{t.label}</button>
        {/each}
      </div>
      <div role="tabpanel">
        {#if app.tab === 'screen'}<ScreenView />{:else if app.tab === 'simulate'}<SimulateView />{:else}<ExportView />{/if}
      </div>
    {:else}
      <div class="card welcome">
        <h1>Read the most relevant articles first</h1>
        <p>Screening thousands of titles and abstracts is the slowest part of a systematic or scoping review. Review Screener puts the records most likely to be relevant at the top, and learns from every decision you make.</p>
        <ol>
          <li><b>Find or load articles:</b> search OpenAlex, or upload an export from PubMed, Scopus, Web of Science, Zotero, EndNote, Rayyan or Covidence.</li>
          <li><b>Describe your review</b> and pick a model. A small Hugging Face language model reads every title and abstract and places them by meaning.</li>
          <li><b>Screen:</b> mark each record relevant or irrelevant. After each decision a classifier is retrained and the rest are re-ranked. You can also mix in citation impact.</li>
          <li><b>Export</b> your decisions to CSV or RIS, or <b>simulate</b> on a finished review to see how much reading the model saves.</li>
        </ol>
        <p class="note small"><b>Private by design.</b> Everything runs in your browser. Uploaded records never leave your device; only the model file is downloaded from Hugging Face, and searches go straight to OpenAlex.</p>
        <p class="small muted">The model changes the <i>order</i>, never the decision: you still read every record you screen. Use it to support, not replace, your review protocol.</p>
      </div>
    {/if}
  </section>
</main>
{/if}

<footer class="foot small muted">
  Made by <a href={AUTHOR.site} rel="author">{AUTHOR.name}</a> · <a href={`mailto:${AUTHOR.email}`}>{AUTHOR.email}</a> · <a href={AUTHOR.linkedin} rel="noopener">LinkedIn</a> · <a href={`${AUTHOR.github}/issues`} rel="noopener">Report a problem</a> · Models via <a href="https://huggingface.co/docs/transformers.js" rel="noopener">Transformers.js</a> · Articles and citations from <a href="https://openalex.org" rel="noopener">OpenAlex</a>
</footer>

<style>
  .top { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.6rem 1.2rem; background: #1c3550; color: #fff; flex-wrap: wrap; }
  .brand { display: flex; gap: 0.6rem; align-items: center; color: #fff; text-decoration: none; }
  .brand span { display: flex; flex-direction: column; line-height: 1.2; }
  .brand small { opacity: 0.8; font-size: 0.78rem; }
  nav { display: flex; gap: 0.3rem; align-items: center; flex-wrap: wrap; }
  .byline { color: #fff; opacity: 0.85; font-size: 0.85rem; margin-right: 0.4rem; }
  :global(.btn.light) { color: #fff; }
  :global(.btn.light:hover) { background: rgb(255 255 255 / 0.12); }
  .layout { display: grid; grid-template-columns: 22rem minmax(0, 1fr); gap: 1rem; padding: 1rem 1.2rem; max-width: 1500px; margin: 0 auto; align-items: start; }
  @media (max-width: 860px) { .layout { grid-template-columns: 1fr; } }
  .left { display: flex; flex-direction: column; gap: 0.8rem; }
  .right { min-width: 0; }
  .tabs { display: flex; gap: 0.2rem; margin-bottom: 0.8rem; border-bottom: 1px solid var(--line); }
  .tabs button { border: 0; background: none; padding: 0.5rem 0.9rem; cursor: pointer; font-size: 0.95rem; color: var(--muted); border-bottom: 3px solid transparent; margin-bottom: -1px; }
  .tabs button[aria-selected='true'] { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
  .welcome { padding: 1.6rem 1.8rem; max-width: 46rem; }
  .welcome h1 { font-size: 1.5rem; margin-bottom: 0.6rem; }
  .welcome ol { padding-left: 1.2rem; display: flex; flex-direction: column; gap: 0.4rem; }
  .foot { text-align: center; padding: 1.2rem; }
</style>
