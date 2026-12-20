<script lang="ts">
  import { MODELS } from '../engine/models';
  let { author, onclose }: { author: { name: string; site: string; email: string; github: string }; onclose: () => void } = $props();

  const refs = [
    ['Boetje, J., & van de Schoot, R. (2024). The SAFE procedure: A practical stopping heuristic for active learning-based screening in systematic reviews and meta-analyses. Systematic Reviews, 13, 81.', 'https://doi.org/10.1186/s13643-024-02502-7'],
    ['Cohen, A. M., Hersh, W. R., Peterson, K., & Yen, P.-Y. (2006). Reducing workload in systematic review preparation using automated citation classification. JAMIA, 13(2), 206–219.', 'https://doi.org/10.1197/jamia.M1929'],
    ['De Bruin, J., Ma, Y., Ferdinands, G., Teijema, J., & van de Schoot, R. (2023). SYNERGY: Open machine learning dataset on study selection in systematic reviews. DataverseNL.', 'https://doi.org/10.34894/HE6NAQ'],
    ['Priem, J., Piwowar, H., & Orr, R. (2022). OpenAlex: A fully-open index of scholarly works, authors, venues, institutions, and concepts. arXiv:2205.01833.', 'https://arxiv.org/abs/2205.01833'],
    ['Reimers, N., & Gurevych, I. (2019). Sentence-BERT: Sentence embeddings using Siamese BERT-networks. Proceedings of EMNLP-IJCNLP 2019, 3982–3992.', 'https://doi.org/10.18653/v1/D19-1410'],
    ['van de Schoot, R., de Bruin, J., Schram, R., et al. (2021). An open source machine learning framework for efficient and transparent systematic reviews. Nature Machine Intelligence, 3, 125–133.', 'https://doi.org/10.1038/s42256-020-00287-7'],
    ['Wang, W., Wei, F., Dong, L., Bao, H., Yang, N., & Zhou, M. (2020). MiniLM: Deep self-attention distillation for task-agnostic compression of pre-trained transformers. NeurIPS 33.', 'https://arxiv.org/abs/2002.10957'],
    ['Xiao, S., Liu, Z., Zhang, P., & Muennighoff, N. (2023). C-Pack: Packaged resources to advance general Chinese embedding (BGE models). arXiv:2309.07597.', 'https://arxiv.org/abs/2309.07597'],
  ];
</script>

<section class="about card" aria-labelledby="about-h">
  <h2 id="about-h">How Review Screener works</h2>
  <ol>
    <li><b>Reading the records.</b> A sentence-transformer model from Hugging Face turns each title and abstract into a list of 384 numbers (an <i>embedding</i>) that captures its meaning, so “heart attack” and “myocardial infarction” land close together. It runs in your browser with Transformers.js. The classic alternative, TF-IDF, counts shared words and phrases instead.</li>
    <li><b>A first order.</b> Your review question is embedded the same way, and records are sorted by how close they are to it.</li>
    <li><b>Learning from you (active learning).</b> Once you have marked at least one relevant and one irrelevant record, a logistic regression classifier is trained on your decisions, with both classes weighted equally because relevant records are rare. Every unscreened record is re-scored, and the most likely relevant one is shown next. This repeats after each decision.</li>
    <li><b>Citation impact (optional).</b> The final order can mix relevance with citation impact: OpenAlex's normalised citation percentile, which compares each paper with papers from the same field and year, or else citations per year within your set. A high weight can push aside new or less-cited studies, so keep it low for systematic reviews.</li>
    <li><b>Stopping.</b> The tool never decides when you are done. Stopping rules such as the SAFE procedure (Boetje &amp; van de Schoot, 2024) combine a long run of irrelevant records with a minimum amount screened and a check with a second model.</li>
  </ol>
  <p><b>Models:</b> {#each MODELS as m, i}<a href={`https://huggingface.co/${m.source}`} rel="noopener">{m.source}</a> (ONNX: <a href={`https://huggingface.co/${m.hf}`} rel="noopener">{m.hf}</a>){i < MODELS.length - 1 ? '; ' : '.'}{/each}</p>
  <p><b>Benchmark:</b> the GitHub repository includes a script that replays seven published reviews from the open SYNERGY dataset and reports work saved (WSS@95%) for each model.</p>
  <h3>References</h3>
  <ul class="refs small">{#each refs as [text, url]}<li>{text} <a href={url} rel="noopener">{url.replace('https://', '')}</a></li>{/each}</ul>
  <p class="small">Made by <a href={author.site} rel="author">{author.name}</a>. Questions or ideas: <a href={`mailto:${author.email}`}>{author.email}</a> or <a href={`${author.github}/issues`} rel="noopener">open an issue</a>. MIT licence.</p>
  <button class="btn small" type="button" onclick={onclose}>Close</button>
</section>

<style>
  .about { margin: 1rem auto 0; max-width: 60rem; padding: 1.2rem 1.5rem; }
  .about h2 { font-size: 1.2rem; margin-bottom: 0.5rem; }
  .about h3 { font-size: 1rem; margin-top: 0.8rem; }
  .about ol { padding-left: 1.2rem; display: flex; flex-direction: column; gap: 0.4rem; }
  .refs { padding-left: 1.1rem; display: flex; flex-direction: column; gap: 0.25rem; }
  .refs a { word-break: break-all; }
</style>
