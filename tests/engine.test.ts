import { describe, it, expect } from 'vitest';
import { parseCSV, parseRIS, parsePubMed, parseFile } from '../src/engine/parse';
import { tfidf } from '../src/engine/features';
import { Screener } from '../src/engine/screener';
import { simulate, metrics } from '../src/engine/simulate';
import { percentiles, impactScores } from '../src/engine/impact';
import { invertAbstract } from '../src/engine/openalex';
import { toCSV, toRIS } from '../src/engine/export';

const docs = [
  ['Telehealth for blood pressure control', 'Remote monitoring of hypertension in adults lowered blood pressure.', 1],
  ['Home blood pressure telemonitoring trial', 'Telemonitoring hypertension patients improved blood pressure control.', 1],
  ['Hypertension telehealth coaching', 'Telehealth coaching and blood pressure in hypertension.', 1],
  ['Soil bacteria in wheat fields', 'Bacterial communities in agricultural soil.', 0],
  ['Deep learning for image segmentation', 'Convolutional networks segment images.', 0],
  ['Coral reef bleaching', 'Ocean warming causes coral bleaching.', 0],
  ['Medieval trade routes', 'Merchants and trade in medieval Europe.', 0],
  ['Wheat yield and soil nitrogen', 'Nitrogen fertiliser increases wheat yield.', 0],
];
const csv = 'title,abstract,label_included\n' + docs.map((d) => `"${d[0]}","${d[1]}",${d[2]}`).join('\n');

describe('parsing', () => {
  it('reads CSV with quotes and labels', () => {
    const p = parseCSV('Title,Abstract,DOI\n"A, b","x ""y""",https://doi.org/10.1000/abc\n');
    expect(p.records[0]).toMatchObject({ title: 'A, b', abstract: 'x "y"', doi: '10.1000/abc' });
    expect(parseCSV(csv).records.filter((r) => r.label === 1)).toHaveLength(3);
  });
  it('reads RIS including wrapped lines and our own labels', () => {
    const p = parseRIS('TY  - JOUR\nTI  - First\nAB  - Long\n  abstract\nAU  - Doe, J\nPY  - 2020\nKW  - screener:include\nER  - \nTY  - JOUR\nT1  - Second\nER  - \n');
    expect(p.records).toHaveLength(2);
    expect(p.records[0]).toMatchObject({ title: 'First', abstract: 'Long abstract', year: '2020', label: 1 });
  });
  it('reads PubMed format', () => {
    const p = parsePubMed('PMID- 1\nTI  - A title\n      continued\nAB  - Text.\nDP  - 2021 Jan\nAID - 10.5555/x [doi]\n\nPMID- 2\nTI  - B\n');
    expect(p.records[0]).toMatchObject({ title: 'A title continued', year: '2021', doi: '10.5555/x' });
    expect(parseFile('x.txt', 'PMID- 1\nTI  - A\n').format).toBe('pubmed');
  });
});

describe('screening', () => {
  const recs = parseCSV(csv).records;
  const f = tfidf(recs.map((r) => r.title + '. ' + r.abstract));
  it('ranks by the review question first', () => {
    const s = new Screener(f, { query: f.embedQuery!('telehealth hypertension blood pressure') as never });
    expect(s.phase).toBe('question');
    expect(recs[s.next()!].label).toBe(1);
  });
  it('trains on decisions and puts relevant records first', () => {
    const s = new Screener(f);
    s.label(0, 1); s.label(3, 0);
    expect(s.phase).toBe('model');
    const top2 = s.ranking(2).map((i) => recs[i].label);
    expect(top2).toEqual([1, 1]);
    expect(s.explain(1).terms?.length).toBeGreaterThan(0);
    s.undo();
    expect(s.counts.screened).toBe(1);
  });
  it('simulates and computes WSS', async () => {
    const r = await simulate(f, recs.map((x) => x.label!), { seed: 3 });
    expect(r.R).toBe(2);
    expect(r.foundAt).toEqual([1, 2]);
    expect(r.wss95).toBeGreaterThan(0.5);
    expect(metrics([1, 2], 10, 2).wss95).toBeCloseTo(0.8 - 0.05);
  });
  it('mixes in citation impact when asked', () => {
    const s = new Screener(f, { impact: Float32Array.from([0, 0, 1, 0, 0, 0, 0, 0]), impactWeight: 0.5 });
    s.label(0, 1); s.label(3, 0);
    expect(s.next()).toBe(2);
  });
});

describe('citations and export', () => {
  it('percentiles handle ties', () => Array.from(percentiles([5, 1, 5, 3])).forEach((v, i) => expect(v).toBeCloseTo([5 / 6, 0, 5 / 6, 1 / 3][i], 5)));
  it('uses citations per year', () => {
    const imp = impactScores([{ id: 0, title: 'a', abstract: '', year: '2000', citedBy: 100 }, { id: 1, title: 'b', abstract: '', year: '2024', citedBy: 30 }, { id: 2, title: 'c', abstract: '' }], 2025)!;
    expect(imp[1]).toBeGreaterThan(imp[0]);
    expect(imp[2]).toBe(0.5);
  });
  it('rebuilds OpenAlex abstracts', () => expect(invertAbstract({ world: [1], Hello: [0] })).toBe('Hello world'));
  it('exports CSV and RIS that read back in', () => {
    const recs = parseCSV(csv).records;
    const s = new Screener(tfidf(recs.map((r) => r.title)));
    s.label(0, 1); s.label(4, 0);
    const back = parseCSV(toCSV(recs, s));
    expect(back.records[0].label).toBe(1);
    expect(back.records[4].label).toBe(0);
    expect(parseRIS(toRIS(recs, s, 'include')).records).toHaveLength(1);
  });
});
