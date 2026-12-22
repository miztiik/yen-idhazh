# What still runs in Python

**Last Updated**: 2026-12-22

Which parts of the pipeline still need Python, what keeping each one costs, and what would move it to TypeScript.

The [Digest jobs](../concepts/pipeline-loop.md#one-digest-run-job-by-job) use TypeScript for planning, Work, Record and publication, including retry and retained recovery. TypeScript also runs the search encoder and HHEM scorer and calls the separate UniEval and text-analysis services. Table A lists the remaining Python boundaries.

A third-party program this project starts and calls, such as llama.cpp's `llama-server`, counts as bought under `CLAUDE.md` Guardrail #8, whatever language it is written in. The code that installs and starts it is this project's own Python (Table A row A5).

The Python Pages, trial, Live telemetry and Gardener producers still validate
their own completed work. [Native main delivery](publishing/committing.md#deliver-completed-python-output-to-main)
owns the ordinary Git transaction, so those jobs need both runtimes. The
Live telemetry orphan-branch writer and Gardener's scheduled history rewrite
remain separate Python operations.

The judge's `pair-verdicts` and `threshold-history` row validation, column
metadata and historical admission now belong to TypeScript. Their
[bridge](contracts/persistence.md#the-door) supplies the Python gardener,
live-snapshot builder and day-removal code with validated dictionaries and
native column descriptions. Those lifecycle operations and the physical
PyArrow renderer remain Python; this does not move `holdout-pairs`.
The Python row mirrors, their unused diagnostic helper chain and the two
hand-kept publication projections are removed. Native tests own row behavior
and frontend bindings; Python tests still exercise the real lifecycle and
original physical integrity. The standalone `MergeFloorSupport` type remains
Python without retaining the retired draw declaration.

## How a piece comes in

A piece that runs a transformer moves the way HHEM scoring and the search vectors did. Convert the checkpoint to a graph the TypeScript runtime reads and prove it on recorded cases, serve it from a TypeScript process on a [job-local listener](../reference/serve-pipeline-apis.md#listener-authority), and give any Python caller a thin client with no in-process fallback ([the faithfulness scorer](evaluation/digest-faithfulness.md), [the search encoder](text-encoder.md#the-search-encoder)). Each row says what that would take for its piece. Retiring a piece or choosing another model is a change to a boundary: `CLAUDE.md` section 6 puts it at Level 4 or 5.

## What is left

Table A - What is left in Python

| Id | Piece | Why it stays, and what that costs | What would move it |
| --- | --- | --- | --- |
| A1 | UniEval summary scoring: `services/summary_evaluator` | The official UniEval summarization checkpoint (named in `config/summary-evals/unieval-evaluator/settings.json`) is one pickled PyTorch file of 3.13 GB on the model hub, with no `safetensors` or ONNX file beside it (read 2026-12-19), so a TypeScript runtime has no graph to load; [the service page](evaluation/summary-evaluator.md#design-rationale) holds the scoring reasons. The service's `model` extra (`torch`, `transformers`, `huggingface-hub`, `sentencepiece`, `nltk`) is 44 wheels and about 241 MB for Linux x86-64 and CPython 3.12, summed from its `uv.lock` on 2026-12-19; `torch` is 184 MB of it. Three manual workflows (`summary-eval-tests.yml`, `yen-ai-pipeline.yml`, `ai-pipeline-tests.yml`) and the `unieval` job of `ci.yml` install it; no digest job does. 102 of the service's 107 tracked files are Python: `git ls-files -- 'services/summary_evaluator/*.py'` lists 76 under `src/`, 23 under `tests/` and 3 under `scripts/` on 2026-12-19. Its caller, `tools/summary-eval`, is TypeScript apart from one standard-library helper, `stop-linux-process.py`, which stops the generator through a Linux process descriptor. | Retire it (the service, its lock and the `unieval` job go) or convert it. Conversion needs a published safetensors or ONNX form of the checkpoint, somewhere to host a file of about 3 GB, and a restricted unpickler to check the conversion against the original weights. The smallest first step is one dispatch that times a random-weight T5-large-shaped graph under Bun on four threads at a 560-token input and records load time, milliseconds a window and peak memory, stopping if a window takes over 10 s or memory passes 8 GB of a runner's 16 GB (both are estimates). The source windows and original-text offsets use the tokenizer and `nltk`, so they stay in Python and only the model call moves; that removes `torch`, 184 of the 241 MB. Either way is Level 5. |
| A2 | GLiNER2 entity extraction: `services/text_analysis/gliner` | Only the manual `ner-tests.yml` workflow runs it; the digest never does. The SDK (`gliner2`) and `torch` sit in the service's own lock, apart from the spaCy service's: 38 wheels and about 231 MB for Linux x86-64 and CPython 3.12, summed from its `uv.lock` on 2026-12-19. Its caller, `tools/text-analysis-caller`, is TypeScript. [How the service runs](text-analysis/gliner-api.md). | A verified ONNX export of the configured checkpoint (third-party exports of fragments exist and are unverified here), and a maintained TypeScript host that does what the Python SDK does today: schema building, span decoding, overlap policy and long-text chunking, proven on recorded spans, which must match exactly, and on recorded confidences (Level 5). |
| A3 | spaCy text analysis: `services/text_analysis/spacy` | The digest's work job and the pipeline tests start it through the `text-analysis-service` action, so Python stays installed there. It brings no heavy dependency: its lock has no `torch` or `transformers`, because the configured pipelines are the small, medium and large English models (`config/text-analysis/settings.json`), which are convolutional, not transformer. [How the service runs](text-analysis/text-analysis-api.md). | A TypeScript equivalent with recorded mention, sentence and span parity, or a decision to drop what it provides. Changing a configured pipeline to a transformer one would add `torch` and `transformers` to this service, and that change would carry its own move to TypeScript. |
| A4 | Story-archive encoding harness: `config/story-runner-requirements.txt`, `.github/workflows/story-archive-encoding.yml` and the `runner_*.py` modules of `backend/idhazh/story_dataset/` | One manual workflow keeps a hash-locked set with `torch`, `transformers` and `sentence-transformers`; it has no effect on the digest. A new runtime would re-encode the whole archive for each candidate encoder, because a saved candidate vector is identified by its bytes. `numpy` is not in the base install: the story modules import it and run where the `dev` extra (through `scikit-learn` and `scipy`) or the runner's own requirements file installs it. | A person chooses retire or keep. Retiring deletes the lock (Level 4). Moving it needs one text-encoder preset for each candidate that survives and a check against recorded vectors at a measured tolerance; the one candidate that runs remote model code (`trust_remote_code` in `config/encoder-comparison.json`) has no preset path (Level 5). |
| A5 | Pipeline-test orchestration and independent operator tools: draw, trial configuration and reporting, model setup, and saved-article replay. | The trial workflow installs the Python package for those utilities; Digest Work and canaries use it for model setup. Assembly, recovery, optional corpus preparation and the review tree do not need it. The independent visual-label and article-replay tools still read their own inputs in Python. | Move the trial utilities only when `config/pipeline-tests.json` and the trial-ledger contracts have a TypeScript owner. |
| A6 | The Python extractor, `backend/idhazh/extract.py` with `trafilatura`, and the trimmed `backend/idhazh/fetch.py` | The production planner owns page fetching and extraction. Python tooling still imports token-budget helpers, `TOKENS_PER_WORD` and the reference dataset's `EXTRACTOR_VERSION`; independent tests still construct articles with `to_article*`. `trafilatura` stays installed under its `<2.3` ceiling because 2.3.0 changed what it keeps and the committed fixtures and thresholds were measured on 2.2. `fetch.py` keeps the response and refusal vocabulary other code imports. | Separate the shared token-budget helpers and migrate the independent tests and the reference dataset's stamp before retiring the extractor. Retire `fetch.py` once its remaining vocabulary has a named home. |
| A7 | Knobs no code reads now: `ExtractConfig.user_agent` and `request_timeout_seconds`, and `reference_dataset.request_delay_seconds` and `article_words_min` | Each is declared and nothing reads it: `git grep` finds only the declaration. They stay because removing a field would make a file that names it unreadable: `config/idhazh.json` names all four, `ReferenceDatasetLocalConfig.extract` embeds `ExtractConfig` with unknown fields refused, and a frozen reference collection's `config.json` names `user_agent`, `request_timeout_seconds` and `request_delay_seconds`. | Retire the reference-dataset tool, or read every frozen collection's config and find none that names them. |

## See also

- [../concepts/pipeline-loop.md](../concepts/pipeline-loop.md#one-digest-run-job-by-job) - the jobs of one digest run and their remaining Python dependencies.
- [text-encoder.md](text-encoder.md#the-search-encoder) - the TypeScript search encoder that replaced the in-process Python encoder.
- [evaluation/summary-evaluator.md](evaluation/summary-evaluator.md) - how the Python UniEval service serves its scores.
- [evaluation/hhem-evaluation-api.md](evaluation/hhem-evaluation-api.md) - the TypeScript scorer that serves HHEM.
- [text-analysis/gliner-api.md](text-analysis/gliner-api.md) and [text-analysis/text-analysis-api.md](text-analysis/text-analysis-api.md) - the two text-analysis services.
- [sources/trust-boundary.md](sources/trust-boundary.md#no-code-reads-robots-files) - why no Python code fetches pages or reads robots files.
- [../reference/github-actions.md](../reference/github-actions.md#pipeline-tests) - the pipeline tests that still run Python.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #8, the buy order; section 6, the correction level of each way in.
