# What still runs in Python

**Last Updated**: 2026-12-27

Which parts of the pipeline still need Python, what keeping each one costs, and what would move it to TypeScript.

The [Digest jobs](../concepts/pipeline-loop.md#one-digest-run-job-by-job) use TypeScript for planning, Work, Record and publication, including retry and retained recovery. TypeScript also runs the search encoder and HHEM scorer and calls the separate UniEval and text-analysis services. Table A lists the remaining Python boundaries.

The [shared TypeScript serving task](../reference/ci-model-runtime.md) prepares,
starts and calls llama.cpp. Inference still runs in the native executable.
Python starts and calls no llama server.

The [Pages publication](../reference/github-actions.md#pages-publication) and
[Live telemetry](../reference/github-actions.md#live-telemetry) runs start no
Python: TypeScript APIs decide, publish and record them. The
[Gardener](publishing/idhazh-gardener.md) jobs and its
[operator commands](publishing/idhazh-gardener.md#local-runs) start no Python
either. The [pipeline tests](../reference/github-actions.md#pipeline-tests) plan,
run, report and commit in TypeScript; Python reaches them only through the spaCy
text-analysis service in Table A. In CI, the `gates` and `site` jobs install no
Python; a separate `python` job checks the encoder study and its config loader.

Every ledger is read and written by TypeScript, and the TypeScript schemas in
`packages/common-contracts/` and the services own every persisted payload and
config file. The Python contracts left are what the encoder study reads.

## How a piece comes in

A piece that runs a transformer moves the way HHEM scoring and the search vectors did. Convert the checkpoint to a graph the TypeScript runtime reads and prove it on recorded cases, serve it from a TypeScript process on a [job-local listener](../reference/serve-pipeline-apis.md#listener-authority), and give any Python caller a thin client with no in-process fallback ([the faithfulness scorer](evaluation/digest-faithfulness.md), [the search encoder](text-encoder.md#the-search-encoder)). Each row says what that would take for its piece. Retiring a piece or choosing another model is a change to a boundary: `CLAUDE.md` section 6 puts it at Level 4 or 5.

## What is left

Table A - What is left in Python

| Id | Piece | Why it stays, and what that costs | What would move it |
| --- | --- | --- | --- |
| A1 | UniEval summary scoring: `services/summary_evaluator` | The checkpoint in `config/summary-evals/unieval-evaluator/settings.json` was available only as a 3.13 GB PyTorch file on 2026-12-19, not as a graph a TypeScript runtime can load. The model environment totals about 241 MB on Linux x86-64 with CPython 3.12, including 184 MB for `torch`, from the lock on that date. Three manual evaluation workflows and the `unieval` CI job install it; Digest does not. Its caller, `tools/summary-eval`, is TypeScript. | Retiring it removes the service and its CI job. Moving just inference needs a verified graph with parity against the checkpoint and a runner resource check. The tokenizer and source-window code would stay in Python. See the [service rationale](evaluation/summary-evaluator.md#design-rationale). |
| A2 | GLiNER2 entity extraction: `services/text_analysis/gliner` | Only the manual `ner-tests.yml` workflow runs it; the digest never does. The SDK (`gliner2`) and `torch` sit in the service's own lock, apart from the spaCy service's: 38 wheels and about 231 MB for Linux x86-64 and CPython 3.12, summed from its `uv.lock` on 2026-12-19. Its caller, `tools/text-analysis-caller`, is TypeScript. [How the service runs](text-analysis/gliner-api.md). | A verified ONNX export of the configured checkpoint (third-party exports of fragments exist and are unverified here), and a maintained TypeScript host that does what the Python SDK does today: schema building, span decoding, overlap policy and long-text chunking, proven on recorded spans, which must match exactly, and on recorded confidences (Level 5). |
| A3 | spaCy text analysis: `services/text_analysis/spacy` | The digest's work job and the pipeline tests start it through the `text-analysis-service` action, so Python stays installed there. It brings no heavy dependency: its lock has no `torch` or `transformers`, because the configured pipelines are the small, medium and large English models (`config/text-analysis/settings.json`), which are convolutional, not transformer. [How the service runs](text-analysis/text-analysis-api.md). | A TypeScript equivalent with recorded mention, sentence and span parity, or a decision to drop what it provides. Changing a configured pipeline to a transformer one would add `torch` and `transformers` to this service, and that change would carry its own move to TypeScript. |
| A4 | Encoder study, story dataset: `backend/idhazh/story_dataset/`, the offline article-neighbour evaluation | A person runs them; no workflow runs them. Their encoding commands import `torch` and `sentence-transformers`, which the Python package does not install. `numpy` comes with the `dev` extra (through `scikit-learn`). | A person retires them or ports them. Porting the encoding needs one text-encoder preset for each candidate that survives and a check against recorded vectors at a measured tolerance; the one candidate that runs remote model code (`trust_remote_code` in `config/encoder-comparison.json`) has no preset path (Level 5). |
| A8 | Topic grouping and its scores: `services/track-topics/worker/` (BERTopic; `gensim` for coherence, a 27 MB wheel) | No mature TypeScript library covers BERTopic's pipeline: `umap-js` and `hdbscan-ts` give parts of it, without class-based TF-IDF, representative documents or model saving. The workers embed nothing and install no PyTorch; only the [topic service](track-topics.md) runs them. | A TypeScript pipeline whose topics a person judges as good as these on the same stories (Level 5). |
| A11 | Encoder study, checks: `backend/utilities/`, with the config loader `backend/idhazh/config.py` and the config contracts it reads | A person runs the checks to compare encoders; `measure_retrieval.py` also checks that the month index names every published story. The loader validates the whole app config, so those Python config contracts stay as a second reader of `config/`; CI loads the committed config with them, so a change the study cannot read fails. | Move each check to TypeScript once an encoder performance ledger records what it measures; the loader and contracts then go with the study. |

## See also

- [../concepts/pipeline-loop.md](../concepts/pipeline-loop.md#one-digest-run-job-by-job) - the jobs of one digest run and their remaining Python dependencies.
- [text-encoder.md](text-encoder.md#the-search-encoder) - the TypeScript search encoder.
- [evaluation/summary-evaluator.md](evaluation/summary-evaluator.md) - how the Python UniEval service serves its scores.
- [evaluation/hhem-evaluation-api.md](evaluation/hhem-evaluation-api.md) - the TypeScript scorer that serves HHEM.
- [text-analysis/gliner-api.md](text-analysis/gliner-api.md) and [text-analysis/text-analysis-api.md](text-analysis/text-analysis-api.md) - the two text-analysis services.
- [sources/trust-boundary.md](sources/trust-boundary.md#no-code-reads-robots-files) - why no code reads robots files.
- [../reference/github-actions.md](../reference/github-actions.md#pipeline-tests) - the pipeline tests, which start the spaCy service.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #8, the buy order; section 6, the correction level of each way in.
