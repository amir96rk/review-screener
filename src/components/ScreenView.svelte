<script lang="ts">
  import { app, engine, decide, undo, resetDecisions, truthOf, hasTruth } from '../state.svelte';
  import { tokenize } from '../engine/features';
  import { perYear } from '../engine/impact';
  import LineChart from './LineChart.svelte';

  const s = $derived((app.v, engine.screener!));
  const current = $derived((app.v, s.next()));
  const rec = $derived(current != null ? app.records[current] : undefined);
  const counts = $derived((app.v, s.counts));
  const streak = $derived((app.v, s.excludeStreak));
  const upNext = $derived((app.v, s.ranking(6).slice(1)));
  const why = $derived((app.v, current != null ? s.explain(current) : {}));
  let lastFeedback = $state<{ title: string; mine: 0 | 1; truth?: 0 | 1 } | null>(null);

  // Words from the question, highlighted in the abstract to help skimming.
  const qWords = $derived(new Set(tokenize(app.question).filter((w) => w.length > 3)));
  function segments(text: string) {
    return text.split(/(\b[\w-]+\b)/).map((t) => ({ t, hit: qWords.has(t.toLowerCase()) || (why.terms?.some((x) => x.term === t.toLowerCase()) ?? false) }));
  }

  function act(l: 0 | 1) {
    if (current == null || !rec) return;
    lastFeedback = { title: rec.title, mine: l, truth: truthOf(current) as 0 | 1 | undefined };
    decide(current, l);
  }
  function onKey(e: KeyboardEvent) {
    if (app.tab !== 'screen' || (e.target as HTMLElement)?.closest('input, textarea, select')) return;
    if (e.key === 'r' || e.key === 'R' || e.key === 'ArrowRight') { e.preventDefault(); act(1); }
    else if (e.key === 'x' || e.key === 'X' || e.key === 'ArrowLeft') { e.preventDefault(); act(0); }
    else if (e.key === 'u' || e.key === 'U') { e.preventDefault(); undo(); lastFeedback = null; }
  }

  // Your own progress: relevant records found vs records screened.
  const mine = $derived.by(() => {
    app.v;
    let found = 0;
    const pts = [{ x: 0, y: 0 }];
    s.history.forEach((id, i) => { found += s.labels.get(id)!; pts.push({ x: i + 1, y: found }); });
    return pts;
  });
  const phaseText = $derived(app.v >= 0 && (
    s.phase === 'model' ? `Ordered by a model trained on your ${counts.screened} decisions` :
    s.phase === 'question' ? 'Ordered by similarity to your review question. Mark one relevant and one irrelevant record to train the model' :
    'Random order (no question given). Mark one relevant and one irrelevant record to train the model'
  ));
  const pctScreened = $derived(counts.screened / counts.total);
  const fmt = (x: number) => (Number.isNaN(x) ? '–' : `${Math.round(x * 100)}%`);
</script>

<svelte:window onkeydown={onKey} />

<div class="screen">
  <section class="main">
    <p class="phase small"><span class={["dot", { on: s.phase === 'model' }]}></span>{phaseText}{#if s.opts.impact && (s.opts.impactWeight ?? 0) > 0}, mixed with citation impact ({Math.round((s.opts.impactWeight ?? 0) * 100)}%){/if}.</p>

    {#if lastFeedback && lastFeedback.truth != null}
      <p class={["note small feedback", { warn: lastFeedback.truth !== lastFeedback.mine }]}>
        {lastFeedback.truth === lastFeedback.mine ? '✓ Same as' : '✗ Different from'} the original reviewers, who
        <b>{lastFeedback.truth ? 'included' : 'excluded'}</b> “{lastFeedback.title.slice(0, 90)}{lastFeedback.title.length > 90 ? '…' : ''}”.
      </p>
    {/if}

    {#if rec && current != null}
      <article class="card rec" aria-live="polite">
        <div class="meta small muted">
          <span>#{counts.screened + 1} to screen</span>
          {#if !Number.isNaN(s.relevance(current))}<span class="pill" title="How likely the model thinks this record is relevant">relevance {fmt(s.relevance(current))}</span>{/if}
          {#if rec.citedBy != null}<span class="pill" title={`OpenAlex citation count${perYear(rec) != null ? `, about ${perYear(rec)!.toFixed(1)} per year` : ''}`}>cited by {rec.citedBy.toLocaleString()}</span>{/if}
          {#if rec.oa}<span class="pill inc">open access</span>{/if}
        </div>
        <h2>{rec.title || '(no title)'}</h2>
        <p class="small muted byline">
          {#if rec.authors}{rec.authors.split(';').slice(0, 4).join(';')}{rec.authors.split(';').length > 4 ? ' et al.' : ''}{/if}
          {#if rec.journal} · <i>{rec.journal}</i>{/if}
          {#if rec.year} · {rec.year}{/if}
          {#if rec.doi} · <a href={`https://doi.org/${rec.doi}`} target="_blank" rel="noopener">DOI ↗</a>{/if}
          {#if rec.oaUrl} · <a href={rec.oaUrl} target="_blank" rel="noopener">Free full text ↗</a>{/if}
        </p>
        <p class="abstract">{#if rec.abstract}{#each segments(rec.abstract) as seg}{#if seg.hit}<mark>{seg.t}</mark>{:else}{seg.t}{/if}{/each}{:else}<span class="muted">No abstract. Decide from the title, or open the DOI.</span>{/if}</p>
        <div class="actions">
          <button class="btn exc" type="button" onclick={() => act(0)}><span class="kbd">X</span> Irrelevant</button>
          <button class="btn inc" type="button" onclick={() => act(1)}><span class="kbd">R</span> Relevant</button>
          <button class="btn ghost small" type="button" onclick={() => { undo(); lastFeedback = null; }} disabled={!counts.screened}><span class="kbd">U</span> Undo</button>
        </div>
        {#if why.terms?.length || why.similar}
          <details class="why small">
            <summary>Why is this shown now?</summary>
            {#if why.terms?.length}<p>Words and phrases pushing it up: {#each why.terms as t, i}<mark>{t.term}</mark>{i < why.terms.length - 1 ? ', ' : ''}{/each}</p>{/if}
            {#if why.similar}<p>Most similar record you marked relevant ({Math.round(why.similar.sim * 100)}% similar): “{app.records[why.similar.id].title}”</p>{/if}
          </details>
        {/if}
      </article>
    {:else}
      <div class="card rec"><h2>All records screened 🎉</h2><p>Export your decisions on the Export tab.</p></div>
    {/if}

    {#if upNext.length}
      <section class="card next">
        <h3 class="small">Up next</h3>
        <ol>{#each upNext as id}<li class="small">{app.records[id].title}</li>{/each}</ol>
      </section>
    {/if}
  </section>

  <aside class="side">
    <section class="card box">
      <div class="stats">
        <div class="stat"><b>{counts.screened.toLocaleString()}</b><span>screened of {counts.total.toLocaleString()}</span></div>
        <div class="stat"><b class="g">{counts.included.toLocaleString()}</b><span>relevant</span></div>
        <div class="stat"><b>{streak}</b><span>irrelevant in a row</span></div>
      </div>
      <div class="bar" aria-hidden="true"><i style:width={`${pctScreened * 100}%`}></i></div>
      {#if counts.screened > 1}
        <LineChart width={300} height={190} xMax={Math.max(10, counts.screened)} yMax={Math.max(2, counts.included)} xLabel="Records screened" yLabel="Relevant found" series={[{ label: 'You', color: 'var(--accent)', points: mine }]} />
        <p class="small muted">A curve that flattens means the relevant records are running out.</p>
      {/if}
    </section>
    <section class="card box small">
      <h3>When can I stop?</h3>
      <p>There is no exact answer: the model only changes the order. Common rules of thumb are to stop after a long run of irrelevant records (for example 50, or 5% of all records, in a row) <i>and</i> after screening a minimum share of the set. Report the rule you used.</p>
      {#if streak >= Math.max(50, Math.round(counts.total * 0.05)) && counts.screened > counts.total * 0.1}
        <p class="note">You have passed {streak} irrelevant records in a row. This may be a reasonable point to stop, or to check with a second model.</p>
      {/if}
      {#if hasTruth()}<p class="muted">Practice mode: after each decision you see what the original reviewers decided.</p>{/if}
      <button class="btn ghost small" type="button" onclick={() => { if (confirm('Clear all your decisions for this file?')) { resetDecisions(); lastFeedback = null; } }} disabled={!counts.screened}>Clear my decisions</button>
    </section>
  </aside>
</div>

<style>
  .screen { display: grid; grid-template-columns: minmax(0, 1fr) 19rem; gap: 1rem; align-items: start; }
  @media (max-width: 980px) { .screen { grid-template-columns: 1fr; } }
  .main { display: flex; flex-direction: column; gap: 0.8rem; min-width: 0; }
  .phase { margin: 0; color: var(--muted); display: flex; align-items: center; gap: 0.45rem; }
  .dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; background: #b8c2ca; flex: none; }
  .dot.on { background: #2f9e55; }
  .feedback { margin: 0; }
  .rec { padding: 1.2rem 1.3rem; }
  .rec h2 { font-size: 1.2rem; margin: 0.4rem 0 0.3rem; }
  .meta { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  .byline { margin: 0 0 0.7rem; }
  .abstract { white-space: pre-line; margin: 0 0 1rem; max-height: 26rem; overflow: auto; }
  .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .actions .btn:not(.small) { padding: 0.55rem 1.1rem; font-size: 0.95rem; }
  .btn.inc { background: #1f7a3d; border-color: #1f7a3d; color: #fff; }
  .btn.inc:hover { background: #17612f; }
  .btn.exc { background: #fff; border-color: #c9a3a3; color: #8f2424; }
  .btn.exc:hover { background: #fbe7e7; }
  .btn .kbd { background: rgb(0 0 0 / 0.08); }
  .btn.inc .kbd { background: rgb(255 255 255 / 0.2); }
  .why { margin-top: 0.8rem; }
  .why summary { cursor: pointer; color: var(--muted); }
  .why p { margin: 0.4rem 0 0; }
  .next { padding: 0.8rem 1rem; }
  .next h3 { margin: 0 0 0.3rem; color: var(--muted); }
  .next ol { margin: 0; padding-left: 1.2rem; display: flex; flex-direction: column; gap: 0.2rem; }
  .side { display: flex; flex-direction: column; gap: 0.8rem; }
  .box { padding: 0.9rem 1rem; display: flex; flex-direction: column; gap: 0.6rem; }
  .box h3 { font-size: 0.95rem; }
  .box p { margin: 0; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.4rem; }
  .g { color: #1f7a3d; }
</style>
