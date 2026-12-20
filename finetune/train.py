"""
Fine-tune a small sentence-transformer for systematic review screening, test
it on reviews it has never seen, export it for the browser (ONNX), and
optionally publish it on the Hugging Face Hub.

    pip install -r finetune/requirements.txt
    python finetune/train.py                                   # train + evaluate
    python finetune/train.py --push your-hf-name/screening-minilm  # ...and publish

Idea
----
The screening app ranks records with a classifier trained on embeddings of
titles and abstracts. Those embeddings come from a general-purpose model that
was never shown what "relevant to a review" means. We teach it, using open
data from finished systematic reviews (SYNERGY):

  * records the reviewers INCLUDED in the same review should be close together,
  * and close to the review's question,
  * while records they EXCLUDED (which matched the same database search, so
    they look similar on the surface) should be further away.

Training uses MultipleNegativesRankingLoss with those excluded records as
"hard negatives". The reviews used for testing are kept completely out of
training, so the results show how the model does on a new review.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import random
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BASE = "https://raw.githubusercontent.com/asreview/systematic-review-datasets/metadata-v1-final/datasets/"

# Reviews used for TRAINING. Disjoint from bench/datasets.json (the TEST reviews).
TRAIN = {
    "Cohen_2006/output/online/ACEInhibitors.csv": "ACE inhibitors: drug class review of efficacy and harms",
    "Cohen_2006/output/online/ADHD.csv": "Pharmacologic treatments for attention deficit hyperactivity disorder",
    "Cohen_2006/output/online/Antihistamines.csv": "Newer antihistamines: drug class review",
    "Cohen_2006/output/online/AtypicalAntipsychotics.csv": "Atypical antipsychotic drugs: drug class review",
    "Cohen_2006/output/online/BetaBlockers.csv": "Beta adrenergic blockers: drug class review",
    "Cohen_2006/output/online/CalciumChannelBlockers.csv": "Calcium channel blockers: drug class review",
    "Cohen_2006/output/online/Estrogens.csv": "Estrogens for menopausal symptoms: drug class review",
    "Cohen_2006/output/online/NSAIDS.csv": "Nonsteroidal anti-inflammatory drugs: drug class review",
    "Cohen_2006/output/online/Opiods.csv": "Long-acting opioid analgesics for chronic non-cancer pain",
    "Cohen_2006/output/online/OralHypoglycemics.csv": "Oral hypoglycemic agents for type 2 diabetes",
    "Cohen_2006/output/online/ProtonPumpInhibitors.csv": "Proton pump inhibitors: drug class review",
    "Cohen_2006/output/online/SkeletalMuscleRelaxants.csv": "Skeletal muscle relaxants: drug class review",
    "Cohen_2006/output/online/Statins.csv": "HMG-CoA reductase inhibitors (statins): drug class review",
    "Cohen_2006/output/online/Triptans.csv": "Triptans for migraine: drug class review",
    "Cohen_2006/output/online/UrinaryIncontinence.csv": "Drugs for overactive bladder and urinary incontinence",
    "van_Dis_2020/output/van_Dis_2020.csv": "Long-term outcomes of cognitive behavioral therapy for anxiety-related disorders",
    "Hall_Wahono_Radjenovic_Kitchenham/output/Hall_2012.csv": "A systematic literature review on fault prediction performance in software engineering",
    "Hall_Wahono_Radjenovic_Kitchenham/output/Kitchenham_2010.csv": "Systematic literature reviews in software engineering: a tertiary study",
    "Hall_Wahono_Radjenovic_Kitchenham/output/Radjenovic_2013.csv": "Software fault prediction metrics: a systematic literature review",
    "Hall_Wahono_Radjenovic_Kitchenham/output/Wahono_2015.csv": "A systematic literature review of software defect prediction",
}

csv.field_size_limit(10**9)


def fetch(url: str, cache: Path) -> str:
    cache.parent.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        with urllib.request.urlopen(url) as r:
            cache.write_bytes(r.read())
    return cache.read_text(encoding="utf-8", errors="replace")


def load_review(text: str) -> tuple[list[str], np.ndarray]:
    rows = list(csv.DictReader(io.StringIO(text)))
    docs, y = [], []
    for r in rows:
        lab = (r.get("label_included") or "").strip()
        t = ". ".join(x for x in [(r.get("title") or "").strip(), (r.get("abstract") or "").strip()] if x)
        if lab in ("0", "1") and t:
            docs.append(t[:3000])
            y.append(int(lab))
    return docs, np.array(y)


# ------------------------------------------------------------- training data
def build_examples(reviews, per_review: int, seed: int):
    """(anchor, positive, hard negative) triplets from each training review."""
    rnd = random.Random(seed)
    ex = []
    for question, docs, y in reviews:
        inc = [d for d, l in zip(docs, y) if l == 1]
        exc = [d for d, l in zip(docs, y) if l == 0]
        if len(inc) < 2 or not exc:
            continue
        n = min(per_review, 4 * len(inc))
        for k in range(n):
            pos = rnd.choice(inc)
            neg = rnd.choice(exc)
            # Half the anchors are the review question, half another included record.
            anchor = question if k % 2 == 0 else rnd.choice([d for d in inc if d is not pos] or [question])
            ex.append((anchor, pos, neg))
    rnd.shuffle(ex)
    return ex


# ---------------------------------------------------------------- simulation
def simulate(X: np.ndarray, y: np.ndarray, seed: int, batch_fraction=0.02, C=1.0) -> dict:
    """Same procedure as the app (src/engine/simulate.ts): 1 relevant + 1 irrelevant
    random start, balanced logistic regression, retrain on a 2% schedule."""
    import warnings
    from sklearn.linear_model import LogisticRegression

    warnings.filterwarnings("ignore", category=FutureWarning)

    rnd = np.random.default_rng(seed)
    inc, exc = np.flatnonzero(y == 1), np.flatnonzero(y == 0)
    priors = [int(rnd.choice(inc)), int(rnd.choice(exc))]
    labeled = np.zeros(len(y), bool)
    labeled[priors] = True
    N, R = len(y) - 2, int(y.sum()) - 1
    found_at, screened, since = [], 0, 0
    clf = LogisticRegression(C=C, class_weight="balanced", max_iter=1000)
    scores = None
    while len(found_at) < R:
        if scores is None or since >= max(1, int(screened * batch_fraction)):
            clf.fit(X[labeled], y[labeled])
            scores = clf.decision_function(X)
            since = 0
        s = np.where(labeled, -np.inf, scores)
        i = int(np.argmax(s))
        labeled[i] = True
        screened += 1
        since += 1
        if y[i] == 1:
            found_at.append(screened)
    need95 = found_at[max(0, math.ceil(0.95 * R) - 1)]
    return {"wss95": (N - need95) / N - 0.05, "recall10": sum(f <= int(0.1 * N) for f in found_at) / R}


def evaluate(model, test_sets, seeds=(1, 2, 3, 4, 5)) -> dict:
    out = {}
    for name, docs, y in test_sets:
        X = model.encode(docs, batch_size=64, normalize_embeddings=True, show_progress_bar=False)
        runs = [simulate(X, y, s) for s in seeds]
        out[name] = {k: float(np.mean([r[k] for r in runs])) for k in runs[0]}
        print(f"    {name:26s} WSS@95 {out[name]['wss95']*100:5.1f}%  Recall@10 {out[name]['recall10']*100:5.1f}%", flush=True)
    out["_mean"] = {k: float(np.mean([v[k] for n, v in out.items() if n != "_mean"])) for k in ("wss95", "recall10")}
    return out


# ----------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="sentence-transformers/all-MiniLM-L6-v2")
    ap.add_argument("--out", default=str(ROOT / "finetune" / "output" / "screening-minilm"))
    ap.add_argument("--per-review", type=int, default=400, help="max training triplets per review")
    ap.add_argument("--epochs", type=int, default=1)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=2e-5)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--max-test-records", type=int, default=0, help="for quick CPU trials: subsample test reviews (0 = all)")
    ap.add_argument("--skip-base-eval", action="store_true")
    ap.add_argument("--push", default="", help="Hugging Face repo id to publish to, e.g. your-name/screening-minilm")
    a = ap.parse_args()

    from datasets import Dataset
    from sentence_transformers import SentenceTransformer, SentenceTransformerTrainer, SentenceTransformerTrainingArguments
    from sentence_transformers.losses import MultipleNegativesRankingLoss
    from sentence_transformers.training_args import BatchSamplers

    cache = ROOT / "finetune" / "data"
    print("Loading training reviews…", flush=True)
    train = []
    for path, question in TRAIN.items():
        docs, y = load_review(fetch(BASE + path, cache / Path(path).name))
        train.append((question, docs, y))
        print(f"  {Path(path).stem:24s} {len(docs):6d} records, {int(y.sum()):4d} included")

    print("Loading test reviews (never used for training)…", flush=True)
    test = []
    for d in json.loads((ROOT / "bench" / "datasets.json").read_text()):
        docs, y = load_review(fetch(d["url"], cache / f"{d['id']}.csv"))
        if a.max_test_records and len(docs) > a.max_test_records:
            rnd = np.random.default_rng(0)
            keep = np.sort(np.concatenate([np.flatnonzero(y == 1), rnd.choice(np.flatnonzero(y == 0), a.max_test_records - int(y.sum()), replace=False)]))
            docs, y = [docs[i] for i in keep], y[keep]
        test.append((d["id"], docs, y))

    results = {"base_model": a.base, "test_reviews": [t[0] for t in test]}
    base = SentenceTransformer(a.base)
    base.max_seq_length = 256  # titles + abstracts; keeps memory use modest
    if not a.skip_base_eval:
        print(f"\nBefore fine-tuning ({a.base}):", flush=True)
        results["before"] = evaluate(base, test)

    ex = build_examples(train, a.per_review, a.seed)
    print(f"\nFine-tuning on {len(ex):,} triplets from {len(train)} reviews…", flush=True)
    ds = Dataset.from_dict({"anchor": [e[0] for e in ex], "positive": [e[1] for e in ex], "negative": [e[2] for e in ex]})
    args = SentenceTransformerTrainingArguments(
        output_dir=str(Path(a.out) / "checkpoints"),
        num_train_epochs=a.epochs,
        per_device_train_batch_size=a.batch,
        learning_rate=a.lr,
        warmup_steps=max(1, len(ex) // a.batch // 10),
        batch_sampler=BatchSamplers.NO_DUPLICATES,
        save_strategy="no",
        logging_steps=50,
        seed=a.seed,
        report_to="none",
    )
    t0 = time.time()
    trainer = SentenceTransformerTrainer(model=base, args=args, train_dataset=ds, loss=MultipleNegativesRankingLoss(base))
    trainer.train()
    results["train"] = {"triplets": len(ex), "reviews": len(train), "epochs": a.epochs, "batch": a.batch, "lr": a.lr, "minutes": round((time.time() - t0) / 60, 1)}

    print("\nAfter fine-tuning:", flush=True)
    results["after"] = evaluate(base, test)

    out = Path(a.out)
    base.save_pretrained(str(out))
    export_onnx(out)
    (out / "results.json").write_text(json.dumps(results, indent=2))
    write_card(out, a, results)
    print(f"\nSaved to {out}")
    if "before" in results:
        b, f = results["before"]["_mean"]["wss95"], results["after"]["_mean"]["wss95"]
        print(f"Mean WSS@95 on unseen reviews: {b*100:.1f}% → {f*100:.1f}%")

    if a.push:
        from huggingface_hub import HfApi
        api = HfApi()
        api.create_repo(a.push, exist_ok=True)
        api.upload_folder(folder_path=str(out), repo_id=a.push, ignore_patterns=["checkpoints/*"])
        print(f"Published: https://huggingface.co/{a.push}")


def export_onnx(out: Path):
    """ONNX weights in the layout Transformers.js expects: onnx/model.onnx (fp32)
    and onnx/model_quantized.onnx (int8, used with dtype 'q8'). Uses torch.onnx
    and onnxruntime directly, so no extra export package is needed."""
    import torch
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from transformers import AutoModel, AutoTokenizer

    tok = AutoTokenizer.from_pretrained(str(out))
    model = AutoModel.from_pretrained(str(out)).eval()
    sample = tok(["a title. an abstract"], return_tensors="pt")
    names = [k for k in ("input_ids", "attention_mask", "token_type_ids") if k in sample]
    (out / "onnx").mkdir(exist_ok=True)
    fp32 = out / "onnx" / "model.onnx"

    class Wrap(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, *args):
            return self.m(**dict(zip(names, args))).last_hidden_state

    dyn = {n: {0: "batch", 1: "sequence"} for n in names}
    dyn["last_hidden_state"] = {0: "batch", 1: "sequence"}
    torch.onnx.export(Wrap(model), tuple(sample[n] for n in names), str(fp32), input_names=names,
                      output_names=["last_hidden_state"], dynamic_axes=dyn, opset_version=17, dynamo=False)
    quantize_dynamic(str(fp32), str(out / "onnx" / "model_quantized.onnx"), weight_type=QuantType.QInt8)


def write_card(out: Path, a, r: dict):
    rows = ""
    for name in r["test_reviews"]:
        b = r.get("before", {}).get(name, {}).get("wss95")
        f = r["after"][name]["wss95"]
        rows += f"| {name} | {'' if b is None else f'{b*100:.1f}%'} | {f*100:.1f}% |\n"
    mb = r.get("before", {}).get("_mean", {}).get("wss95")
    rows += f"| **Mean** | {'' if mb is None else f'**{mb*100:.1f}%**'} | **{r['after']['_mean']['wss95']*100:.1f}%** |\n"
    (out / "README.md").write_text(f"""---
library_name: sentence-transformers
pipeline_tag: sentence-similarity
license: apache-2.0
base_model: {a.base}
tags: [sentence-transformers, feature-extraction, systematic-review, screening, active-learning, transformers.js]
---

# Screening MiniLM: a sentence-transformer for systematic review screening

Fine-tuned from [{a.base}](https://huggingface.co/{a.base}) to place studies that
reviewers **included** in a systematic review closer to each other and to the
review question, and further from studies they **excluded**. It is meant for
title-and-abstract screening with active learning, as in
[Review Screener](https://amirrezakalantari.dev/screener/)
([code](https://github.com/amir96rk/review-screener)).

## Training data

{r['train']['reviews']} finished reviews from the open SYNERGY collection (Cohen et al. 2006
drug class reviews, van Dis et al. 2020, and four software-engineering reviews):
{r['train']['triplets']:,} (anchor, included study, excluded study) triplets, where the
anchor is the review question or another included study. Excluded studies came
from the same database search, so they are hard negatives.
Loss: MultipleNegativesRankingLoss. {r['train']['epochs']} epoch, batch {r['train']['batch']}, learning rate {r['train']['lr']}.

## Evaluation on reviews never seen in training

Simulated screening (1 relevant + 1 irrelevant random start, balanced logistic
regression on the embeddings, retrained as screening goes on; mean of 5 runs).
WSS@95% = share of records you would not need to read to find 95% of the relevant
ones, compared with random order (higher is better).

| Test review | Base model | Fine-tuned |
|---|---|---|
{rows}
## Use

```python
from sentence_transformers import SentenceTransformer
model = SentenceTransformer("{a.push or 'this-model'}")
emb = model.encode(["Title. Abstract ..."], normalize_embeddings=True)
```

In the browser with Transformers.js (ONNX weights are in `onnx/`):

```js
import {{ pipeline }} from '@huggingface/transformers';
const extract = await pipeline('feature-extraction', '{a.push or 'this-model'}', {{ dtype: 'q8' }});
const emb = await extract(['Title. Abstract ...'], {{ pooling: 'mean', normalize: true }});
```

## Limitations

Trained on a small number of reviews, mostly clinical drug reviews, so gains may
be smaller in other fields. The model only changes the order of screening; it
does not make inclusion decisions, and reviewers should still follow a stopping
rule and their protocol.

Made by [Amirreza Kalantari](https://amirrezakalantari.dev).
""")


if __name__ == "__main__":
    sys.exit(main())
