// Writes the benchmark table from bench/results.json into README.md. Run: npm run bench:table
import { readFile, writeFile } from 'node:fs/promises';
const res = JSON.parse(await readFile(new URL('./results.json', import.meta.url), 'utf8'));
const sets = JSON.parse(await readFile(new URL('./datasets.json', import.meta.url), 'utf8'));
const models = [['tfidf', 'TF-IDF (baseline)'], ['minilm', 'all-MiniLM-L6-v2'], ['bge-small', 'bge-small-en-v1.5']].filter(([m]) => res.rows.some((r) => r.model === m));
const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const get = (d, m, start, k = 'wss95') => res.rows.find((r) => r.dataset === d && r.model === m && r.start === start)?.[k];
const mean = (m, start, k = 'wss95') => { const v = sets.map((d) => get(d.id, m, start, k)).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
let md = `WSS@95% (higher is better), start = 1 relevant + 1 irrelevant record, mean of ${res.seeds} runs. Run on ${res.date}.\n\n`;
md += `| Review (topic) | Records | Relevant | ${models.map((m) => m[1]).join(' | ')} |\n|---|---:|---:|${models.map(() => '---:').join('|')}|\n`;
for (const d of sets) md += `| ${d.id.replace(/_/g, ' ')} (${d.topic}) | ${d.records.toLocaleString('en')} | ${d.included} | ${models.map(([m]) => pct(get(d.id, m, '1+1 papers'))).join(' | ')} |\n`;
md += `| **Mean** | | | ${models.map(([m]) => `**${pct(mean(m, '1+1 papers'))}**`).join(' | ')} |\n\n`;
md += `Starting from the review question only (no known papers), mean WSS@95%: ${models.map(([m, n]) => `${n} ${pct(mean(m, 'question only'))}`).join(', ')}.\n`;
md += `Mean recall after screening 10% of records: ${models.map(([m, n]) => `${n} ${pct(mean(m, '1+1 papers', 'recall10'))}`).join(', ')}.\n`;
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
await writeFile(new URL('../README.md', import.meta.url), readme.replace(/<!-- BENCHMARK:START -->[\s\S]*<!-- BENCHMARK:END -->/, `<!-- BENCHMARK:START -->\n${md}<!-- BENCHMARK:END -->`));
console.log(md);
