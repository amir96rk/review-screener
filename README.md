# Review Screener

**AI-assisted title and abstract screening for systematic reviews, running in your browser.**
Search OpenAlex or upload your database exports. A Hugging Face sentence-transformer reads every title and abstract, and an
active-learning classifier puts the records most likely to be relevant first, learning from each decision you make.
You can also mix in citation impact.

**Try it:** https://amirrezakalantari.dev/screener/

Made by [Amirreza Kalantari](https://amirrezakalantari.dev) · [amirk@sc.edu](mailto:amirk@sc.edu) · [LinkedIn](https://www.linkedin.com/in/amirreza-kalantari/)

## The problem

A systematic or scoping review often starts with thousands of search results, and reviewers read every title and abstract to find the few percent that are relevant. That is weeks of work. Screening with active learning (as in ASReview) changes the *order*: the reviewer still decides, but sees the likely relevant records early. That makes it possible to stop well before the end with a documented stopping rule.

## What it does

| | |
|---|---|
| **Find articles** | Keyword search in [OpenAlex](https://openalex.org) (about 250 million works, paywalled and open access, with citation counts), or upload **RIS** (Zotero, EndNote, Mendeley, Rayyan, Covidence), **PubMed** (.nbib/.txt) or **CSV**. |
| **Read them with a language model** | `all-MiniLM-L6-v2` or `bge-small-en-v1.5` from Hugging Face, run in the browser with Transformers.js (WebGPU or WebAssembly). TF-IDF is available as a no-download baseline. |
| **Active learning** | After one relevant and one irrelevant decision, a class-balanced logistic regression is retrained after every decision and re-ranks the rest. Before that, records are ordered by similarity to your review question. |
| **Citation impact** | Optional slider: rank by *(1 − w) × relevance percentile + w × citation impact*, using OpenAlex's field- and year-normalised citation percentile, or citations per year. Google Scholar is not used because it has no public API and its terms do not allow automated access. |
| **Explanations** | "Why is this shown now?": the words pushing a record up, and the most similar record you already marked relevant. |
| **Simulation** | Replay a finished review (hidden answers) to see the recall curve and the work saved (WSS@95%) against random order. |
| **Export** | CSV with every decision, order and score; RIS of relevant or all records. Re-upload the CSV to continue. |

**Privacy:** uploaded records never leave the browser. Only the model weights are downloaded (from the Hugging Face Hub, then cached), and searches go directly to OpenAlex.

## Benchmark

`bench/` replays seven published systematic reviews from the open
[SYNERGY dataset](https://github.com/asreview/synergy-dataset) (CC0 / CC BY 4.0), starting from 1 random relevant and 1 irrelevant
record, averaged over 5 runs (`npm run data && npm run bench`). WSS@95% is the share of records you would not need to read to find
95% of the relevant ones, compared with random order.

<!-- BENCHMARK:START -->
_Results are in [`bench/results.json`](bench/results.json)._
<!-- BENCHMARK:END -->

## Fine-tuned model

`finetune/` fine-tunes `all-MiniLM-L6-v2` on 20 *other* finished reviews (MultipleNegativesRankingLoss, with excluded records from the same search as hard negatives) and evaluates on the 7 benchmark reviews it never saw. It exports ONNX weights for Transformers.js and can publish the model to the Hugging Face Hub:

- Script: [`finetune/train.py`](finetune/train.py)
- Colab notebook (free GPU): [`finetune/finetune_screening_model.ipynb`](finetune/finetune_screening_model.ipynb)

## Limits

- The model changes the order, never the decision. You read every record you screen and need a stopping rule (for example the SAFE procedure).
- Embedding thousands of abstracts in the browser takes a few minutes the first time (it is cached afterwards).
- OpenAlex search returns its top keyword matches (up to 500 here); for a full review, run your search in the bibliographic databases and upload the export.
- Citation impact favours established work. Keep its weight low for systematic reviews.

## Run it yourself

Requirements: Node.js 22.12+.

```bash
git clone https://github.com/amir96rk/review-screener.git
cd review-screener
npm install
npm run dev      # http://localhost:5173/screener/
npm test         # engine tests
npm run build    # static files in dist/screener/
```

Deployment: the app is a Cloudflare Worker with static assets (`wrangler.jsonc`, Worker name `screener`). On amirrezakalantari.dev
the main site forwards `/screener/*` to it.

## Code map

```
src/engine/   parse.ts (CSV/RIS/PubMed) · features.ts (TF-IDF, embeddings) · model.ts (logistic regression)
              screener.ts (active learning) · simulate.ts (WSS, recall) · openalex.ts · impact.ts · export.ts · models.ts
src/          App.svelte, components/, embed.worker.ts (Transformers.js in a Web Worker), state.svelte.ts
bench/        benchmark on SYNERGY reviews     finetune/  fine-tuning script + Colab notebook
worker/       tiny Cloudflare Worker           tests/     vitest
```

## Citing

See [`CITATION.cff`](CITATION.cff), or: Kalantari, A. (2026). *Review Screener: AI-assisted title and abstract screening for systematic reviews* [Computer software]. https://amirrezakalantari.dev/screener/

Datasets: De Bruin, J., et al. (2023). SYNERGY: Open machine learning dataset on study selection in systematic reviews. https://doi.org/10.34894/HE6NAQ

MIT licence.
