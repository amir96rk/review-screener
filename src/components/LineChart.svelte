<script lang="ts">
  interface Series { label: string; color: string; points: { x: number; y: number }[]; dashed?: boolean }
  let { series, xMax, yMax, xLabel, yLabel, height = 220, width = 520, title = '' }: { series: Series[]; xMax: number; yMax: number; xLabel: string; yLabel: string; height?: number; width?: number; title?: string } = $props();
  const W = $derived(width);
  const P = { l: 44, r: 12, t: 12, b: 34 };
  const H = $derived(height);
  const sx = (x: number) => P.l + (x / (xMax || 1)) * (W - P.l - P.r);
  const sy = (y: number) => H - P.b - (y / (yMax || 1)) * (H - P.t - P.b);
  const ticks = (max: number) => { const step = Math.max(1, niceStep(max / 4)); return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step); };
  function niceStep(raw: number) { const p = 10 ** Math.floor(Math.log10(raw || 1)); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
</script>

<figure class="lc">
  <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title || `${yLabel} by ${xLabel}`}>
    {#each ticks(yMax) as t}
      <line class="grid" x1={P.l} x2={W - P.r} y1={sy(t)} y2={sy(t)} />
      <text x={P.l - 6} y={sy(t) + 4} text-anchor="end">{t.toLocaleString()}</text>
    {/each}
    {#each ticks(xMax) as t}
      <text x={sx(t)} y={H - P.b + 15} text-anchor="middle">{t.toLocaleString()}</text>
    {/each}
    <line class="axis" x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} />
    <line class="axis" x1={P.l} x2={P.l} y1={P.t} y2={H - P.b} />
    <text x={(P.l + W - P.r) / 2} y={H - 4} text-anchor="middle">{xLabel}</text>
    <text transform={`translate(11 ${(P.t + H - P.b) / 2}) rotate(-90)`} text-anchor="middle">{yLabel}</text>
    {#each series as s}
      <path d={path(s.points)} fill="none" stroke={s.color} stroke-width="2.2" stroke-dasharray={s.dashed ? '5 4' : undefined} stroke-linejoin="round" />
    {/each}
  </svg>
  {#if series.length > 1}
    <figcaption>
      {#each series as s}<span><i style:background={s.color} class={{ dashed: s.dashed }}></i>{s.label}</span>{/each}
    </figcaption>
  {/if}
</figure>

<style>
  .lc { margin: 0; }
  figcaption { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; font-size: 0.8rem; color: var(--muted); margin-top: 0.3rem; }
  figcaption i { display: inline-block; width: 14px; height: 3px; margin-right: 0.35rem; vertical-align: middle; border-radius: 2px; }
  figcaption i.dashed { background-image: linear-gradient(90deg, transparent 50%, var(--bg) 50%) !important; background-size: 6px 3px; }
</style>
