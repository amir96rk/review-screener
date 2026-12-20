<script lang="ts">
  import { app, engine, getTfidf, hasTruth, currentImpact, tick } from '../state.svelte';
  import { simulate, curve, type SimResult, type SimOptions } from '../engine/simulate';
  import { MODELS } from '../engine/models';
  import type { Label } from '../engine/parse';
  import LineChart from './LineChart.svelte';

  let start = $state<'papers' | 'question'>('papers');
  let seeds = $state(3);
  let withImpact = $state(false);
  let running = $state(false);
  let progress = $state('');
  let results = $state<{ name: string; color: string; runs: SimResult[] }[]>([]);

  const truth = $derived(app.records.map((r) => r.label));
  const usable = $derived(hasTruth() && truth.every((l) => l != null) && truth.includes(1) && truth.includes(0));
  const modelName = (id: string) => (id === 'tfidf' ? 'TF-IDF' : MODELS.find((m) => m.id === id)?.label.split(' (')[0] || id);

  async function run() {
    running = true; results = [];
    const configs: { name: string; color: string; f: NonNullable<typeof engine.features>; q?: SimOptions['query'] }[] = [];
    const sq = engine.screener?.opts.query;
    if (app.preparedWith !== 'tfidf' && engine.features) configs.push({ name: `${modelName(app.preparedWith)} (Hugging Face)`, color: 'var(--accent)', f: engine.features, q: sq });
    const tf = getTfidf();
    configs.push({ name: 'TF-IDF baseline', color: '#c27c0e', f: tf, q: app.question.trim() ? (tf.embedQuery!(app.question) as Float32Array) : undefined });
    const impact = withImpact ? currentImpact() : null;
    for (const c of configs) {
      const runs: SimResult[] = [];
      const n = start === 'question' ? 1 : seeds;
      for (let seed = 1; seed <= n; seed++) {
        runs.push(await simulate(c.f, truth as Label[], {
          seed,
          ...(start === 'question' ? { priorIncluded: 0, priorExcluded: 0, query: c.q } : {}),
          impact, impactWeight: impact ? app.impactWeight : 0,
          onProgress: async (found, total, screened) => { progress = `${c.name}, run ${seed} of ${n}: found ${found} of ${total} relevant after ${screened.toLocaleString()} records`; await tick(); },
        }));
      }
      results = [...results, { name: c.name, color: c.color, runs }];
    }
    running = false; progress = '';
  }

  const avg = (r: SimResult[], k: 'wss95' | 'recall10' | 'recall20') => r.reduce((s, x) => s + x[k], 0) / r.length;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const N = $derived(results[0]?.runs[0].N ?? 0);
  const R = $derived(results[0]?.runs[0].R ?? 0);
  const series = $derived([
    ...results.map((r) => ({ label: r.name, color: r.color, points: curve(r.runs[0].foundAt, r.runs[0].N) })),
    ...(results.length ? [{ label: 'Random order (no AI)', color: '#9aa5ae', dashed: true, points: [{ x: 0, y: 0 }, { x: N, y: R }] }] : []),
  ]);
</script>

<section class="card sim">
  <h2>Test the model on a finished review</h2>
  {#if !usable}
    <p>Simulation needs a file where every record already has the reviewers' final include/exclude decision, used as hidden answers. Try the <b>demo</b> (a published review), or upload a labelled CSV (for example from the <a href="https://github.com/asreview/synergy-dataset" rel="noopener">SYNERGY datasets</a>) and choose “Hidden answers”.</p>
  {:else}
    <p>The computer screens the whole set for you, always taking the record the model ranks highest and “deciding” with the reviewers' real answer. The curve shows how fast the relevant records are found compared with reading in random order.</p>
    <div class="opts">
      <label>Start with
        <select bind:value={start} disabled={running}>
          <option value="papers">1 random relevant + 1 irrelevant record</option>
          <option value="question" disabled={!app.question.trim()}>Only the review question</option>
        </select>
      </label>
      {#if start === 'papers'}
        <label>Repeats (different random starts)
          <select bind:value={seeds} disabled={running}><option value={1}>1</option><option value={3}>3</option><option value={5}>5</option></select>
        </label>
      {/if}
      {#if app.hasCitations}<label class="chk"><input type="checkbox" bind:checked={withImpact} disabled={running} /> Mix in citation impact ({Math.round(app.impactWeight * 100)}%)</label>{/if}
      <button class="btn primary" type="button" onclick={run} disabled={running || !app.ready}>{running ? 'Running…' : 'Run simulation'}</button>
    </div>
    {#if !app.ready}<p class="small muted">Press “Start screening” on the left first, to load the model.</p>{/if}
    {#if progress}<p class="small muted" role="status">{progress}</p>{/if}

    {#if results.length}
      <LineChart height={280} xMax={N} yMax={R} xLabel="Records screened" yLabel="Relevant records found" {series} title="Relevant records found as screening goes on" />
      <table class="data">
        <thead><tr><th>Model</th><th class="num">Work saved (WSS@95%)</th><th class="num">Found after reading 10%</th><th class="num">Found after reading 20%</th></tr></thead>
        <tbody>
          {#each results as r}
            <tr><td>{r.name}</td><td class="num">{pct(avg(r.runs, 'wss95'))}</td><td class="num">{pct(avg(r.runs, 'recall10'))}</td><td class="num">{pct(avg(r.runs, 'recall20'))}</td></tr>
          {/each}
          <tr class="muted"><td>Random order</td><td class="num">0%</td><td class="num">10%</td><td class="num">20%</td></tr>
        </tbody>
      </table>
      <p class="small muted"><b>WSS@95%</b> (work saved over sampling) is the share of records you would not have needed to read to find 95% of the relevant ones, compared with random order. Averages over {results[0].runs.length} run{results[0].runs.length > 1 ? 's' : ''}; {N.toLocaleString()} records and {R} relevant, not counting the starting records.</p>
    {/if}
  {/if}
</section>

<style>
  .sim { padding: 1.2rem 1.3rem; display: flex; flex-direction: column; gap: 0.8rem; }
  .sim h2 { font-size: 1.15rem; }
  .sim p { margin: 0; }
  .opts { display: flex; flex-wrap: wrap; gap: 0.8rem; align-items: end; font-size: 0.88rem; }
  .opts label { display: flex; flex-direction: column; gap: 0.2rem; }
  .opts .chk { flex-direction: row; align-items: center; gap: 0.4rem; }
</style>
