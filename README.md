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
WSS@95% (higher is better), start = 1 relevant + 1 irrelevant record, mean of 5 runs. Run on 2026-12-20.

| Review (topic) | Records | Relevant | TF-IDF (baseline) | all-MiniLM-L6-v2 | bge-small-en-v1.5 |
|---|---:|---:|---:|---:|---:|
| Nagtegaal 2019 (Nudging) | 2,019 | 101 | 68.2% | 58.9% | 62.9% |
| Appenzeller-Herzog 2020 (Wilson disease) | 3,453 | 29 | 66.8% | 56.9% | 43.5% |
| Bannach-Brown 2019 (Animal Model of Depression) | 1,993 | 280 | 42.8% | 49.8% | 59.5% |
| Kwok 2020 (Virus Metagenomics) | 2,481 | 120 | 64.1% | 53.3% | 68.0% |
| Wolters 2018 (Dementia) | 5,019 | 19 | 79.1% | 88.5% | 72.7% |
| van de Schoot 2017 (PTSD Trajectories) | 6,189 | 43 | 91.6% | 89.7% | 91.2% |
| Bos 2018 (Dementia) | 5,746 | 11 | 86.9% | 88.4% | 86.7% |
| **Mean** | | | **71.4%** | **69.3%** | **69.2%** |

Starting from the review question only (no known papers), mean WSS@95%: TF-IDF (baseline) 70.1%, all-MiniLM-L6-v2 71.2%, bge-small-en-v1.5 69.3%.
Mean recall after screening 10% of records: TF-IDF (baseline) 81.3%, all-MiniLM-L6-v2 78.0%, bge-small-en-v1.5 78.7%.
<!-- BENCHMARK:END -->

## Fine-tuning a screening model

`finetune/` fine-tunes `all-MiniLM-L6-v2` on 20 *other* finished reviews from SYNERGY (MultipleNegativesRankingLoss: the
anchor is the review question or an included study, the positive is another included study, and the hard negative is a study
excluded from the same search). It then tests the model on the 7 benchmark reviews it never saw, exports ONNX weights for
Transformers.js (checked to give the same embeddings as PyTorch), and can publish the model to the Hugging Face Hub.

- Script: [`finetune/train.py`](finetune/train.py)
- Colab notebook (free GPU): [`finetune/finetune_screening_model.ipynb`](finetune/finetune_screening_model.ipynb)

**First trial (CPU, small):** 1,820 triplets, 1 epoch, batch 16, with test reviews subsampled to at most 1,500 records (all
relevant ones kept). The same simulation was run before and after training:

| Unseen test review | Before | After |
|---|---:|---:|
| Nagtegaal 2019 | 65.6% | 64.1% |
| Appenzeller-Herzog 2020 | 62.4% | 47.4% |
| Bannach-Brown 2019 | 52.3% | 46.0% |
| Kwok 2020 | 62.3% | 65.3% |
| Wolters 2018 | 84.2% | 78.2% |
| van de Schoot 2017 | 86.0% | 84.4% |
| Bos 2018 | 87.1% | 81.5% |
| **Mean WSS@95%** | **71.4%** | **66.7%** |

This small fine-tune made screening **worse** on reviews it had not seen (−4.7 points), so it is not used in the app. A likely
reason is that 15 of the 20 training reviews are drug-class reviews, so the model learned what "relevant" means for those topics,
not for new ones. Next steps: more and more varied training reviews (the 114 reviews of SYNERGY+), leave-one-review-out
evaluation, and a lower learning rate. The notebook runs the larger setting (400 triplets per review) on a free GPU.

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

Deployment: the app is a Cloudflare Worker with static assets (`wrangler.jsonc`, Worker name `review-screener`). On amirrezakalantari.dev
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
