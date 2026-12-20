// Downloads the benchmark datasets (open SYNERGY systematic review datasets,
// CC0 / CC BY 4.0) into bench/data/. Run: npm run data
import { mkdir, writeFile, access } from 'node:fs/promises';
const list = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('./datasets.json', import.meta.url), 'utf8'));
const dir = new URL('./data/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const d of list) {
  const file = new URL(`${d.id}.csv`, dir);
  try { await access(file); console.log('have', d.id); continue; } catch {}
  const res = await fetch(d.url);
  if (!res.ok) throw new Error(`${d.id}: HTTP ${res.status}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  console.log('got ', d.id);
}
