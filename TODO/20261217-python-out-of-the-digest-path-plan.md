# Take Python out of the digest path

**Last Updated**: 2026-12-17

**Level**: 5 - the writer of published search vectors may change, and the plan stops there for the user. Every other row is Level 2 to 4.

## 0. Operating contract

Table A - Scope and execution

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Take the work a TypeScript service can already do, or can be given at one boundary, out of Python in the digest path - the sentence encoder behind search vectors and article tags, page reading for the pipeline tests, and the transformer runtimes that can leave - and make an optional step that fails cost its own output and nothing else. |
| A2 | Hard scope - in | - Optional steps (search vectors, article tags, coherence) fail alone and record why; one sentence in the principles page.<br>- A search-encoder process in the text-encoder package under its own listener group, a Python client, a paired parity reading, the switch of every Python caller, and deletion of the in-process encoder with `onnxruntime` and `tokenizers`.<br>- One TypeScript composer and one composite action that define the work-shard runtime once for the digest, the planted-canary job and the pipeline tests.<br>- A TypeScript page-planning script over the planner's own fetch, parse and artifact code, and the pipeline tests' plan step on it.<br>- Retire the Python page fetcher, its robots reading, `protego` and the two hand tools that fetch pages.<br>- Table B states every transformer user that stays in Python, its cost and what would bring it in. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | 1. Row #7's reading goes to the user before Row #16 and before any other row writes a published search vector through the TypeScript process; Row #15 waits only for the reading's deciding statistics to hold. Any change to `DigestEmbeddings`, a month-index header, the shape of the `assist` or `classification_encoding` blocks, the browser model files or their path constants stops the executing agent the same way.<br>2. A row finds it must move a persisted shape this plan leaves alone: the selected-articles file, a planner route family, an eval or ledger row, a day payload, or the historical robots vocabulary.<br>3. A row would add a Python pin, version ceiling, hash lock or lock file, or the TypeScript encoder needs an exact runtime version to hold parity.<br>4. Fetched text would reach anything but a committed loopback address or `model_server.base_url`, or a URL, redirect, sanitiser or body-limit check would weaken (Guardrail #11).<br>5. A design needs more memory than a stock runner holds beside the model server, or a 6 h job or 1 GB site is the wall (Guardrail #2): surface it, do not raise it.<br>6. A change to `CLAUDE.md` or `AGENTS.md` is proposed. |
| A5 | Chosen strategy | Give each job to the TypeScript owner at its own boundary, one reversible step at a time: an edge for optional steps first, the encoder process beside the text encoder, parity measured before any writer flips, then the callers; the fetcher goes behind a TypeScript page-planning script; one composer defines the work-shard runtime. The pattern is the one that moved the digest's faithfulness scoring (pull request #2479): a verified conversion of the checkpoint to a portable graph, a TypeScript service on a job-local listener route group, and a thin Python client with no fallback; Table B applies it to each transformer user that stays. Fowler rules architecture and process safety, Andre the parity reading and the removals, Carmack the runtime. |
| A6 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 4. |

Table B - What is out and what it costs

| Id | Out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | The standalone summary evaluator, HHEM and UniEval (`services/summary_evaluator`, `tools/summary-eval`) | `torch`, `transformers`, `sentencepiece` and `nltk` stay in that service's own lock for three manual workflows; `pyproject.toml` prices `torch` plus `transformers` at about 800 MB of wheels. The TypeScript scorer now also serves the standalone HHEM evaluation (`POST /api/2026-12-17/evaluate-faithfulness` in `services/faithfulness-scorer`, window bounds in `config/summary-evals/faithfulness-scorer.json`; pull request #2481), but nothing calls it: `tools/summary-eval` still starts the Python evaluator, with its `hhem` and `unieval` packages, for all three workflows. Retiring the Python HHEM alone removes no dependency, because UniEval shares the extra and the lock. The standalone HHEM windows (`config/summary-evals/hhem-evaluator/settings.json`) are far longer than the digest's, and the scorer's real-model checks run only the recorded cases, which are short, so a window of that length is unproven on the converted graph. | HHEM: one dispatch that scores a window of the configured length through that route and records load time, milliseconds a window and peak memory, then `tools/summary-eval` calls the route and the Python `hhem` package goes. UniEval, the step that removes the lock: retired, or converted. The smallest first step is one dispatch that times a random-weight T5-large-shaped graph under Bun on four threads at a 560-token input and records load time, milliseconds a window and peak memory, stopping if a window takes over 10 s or memory passes 8 GB. Conversion also needs a published safetensors or ONNX form of the checkpoint (the hub copy is one pickled file of about 3.1 GB with neither), somewhere to host an artifact that size, and a restricted unpickler for verification. A UniEval port keeps the overlapping source windows and original-text offsets: its Python planner stays and only the model call moves. Level 5. |
| B2 | GLiNER2.5 NER (`services/text_analysis/gliner`) | `gliner2` and `torch` stay for the manual NER test workflow only; the digest never runs it. The service is its own loopback listener (`python -m gliner_api`) under its own lock, with no environment shared with the spaCy service, and its caller (`tools/text-analysis-caller`) is TypeScript (pull request #2480). | A verified ONNX export of the configured checkpoint (third-party fragment exports exist and are unverified here) and a maintained TypeScript host that holds what the Python SDK holds today - schema building, span decoding, overlap policy, long-text chunking - proven on recorded spans (exact) and confidences. Level 5. |
| B3 | The story-archive encoding harness (`config/story-runner-requirements.txt`, `.github/workflows/story-archive-encoding.yml`, the runner modules of `backend/idhazh/story_dataset/`) | One manual workflow keeps a hash-locked `torch`, `transformers` and `sentence-transformers` set; no digest effect. The event-clustering plan keeps this harness. A new runtime would also re-encode the whole archive per candidate, because saved candidate vectors are identified by their bytes. | The user chooses retire or keep. Retiring deletes the lock (Level 4). Porting needs one text-encoder preset per surviving candidate and a recorded-vector oracle at a measured tolerance, and the one candidate that runs remote model code has no preset path (Level 5). |
| B4 | The Python orchestration of the pipeline tests (`pipeline_draw.py pick`, `pipeline_test_case.py`, `pipeline_test_case_config.py`, `pipeline_test_case_report.py`, `pipeline_test_ledgers.py`, `pipeline_test_publish.py`, `replay_article_calls.py`, `model_refs.py`) and the `idhazh work` and `record` stages they drive | The plan job and each runner still install the Python package. Python stays where it owns the contract being read or is the stage under test. | Moving `config/pipeline-tests.json` and the trial-ledger contracts to TypeScript ownership, or the work stage itself leaving Python (a Level 5 plan). |
| B5 | The Python extractor (`backend/idhazh/extract.py`, `trafilatura`) | `trafilatura` stays installed with its existing `<2.3` ceiling, and `EXTRACTOR_VERSION` still reads its version at import. The work stage still calls its token-budget functions and several test modules still build articles through it. | In order: move the token-budget functions into their own file; stop the test builders calling `to_article*`; then delete `extract.py`, `FetchResult`, `trafilatura` and its ceiling. |
| B6 | Retiring the fetcher-only knobs `ExtractConfig.user_agent`, `request_timeout_seconds` and `request_delay_seconds` | They stay readable and change nothing: `ReferenceDatasetLocalConfig.extract` embeds `ExtractConfig` with extra fields forbidden, so a frozen collection's config may name them. | Retiring the reference-dataset tool, or reading the frozen collections' configs and finding none names them. |
| B7 | Recording which runtime wrote a vector, and re-encoding published days | A day cannot say which arithmetic wrote its vectors, as today; closed days are immutable, so the cutover date names the writer. | The user's decision at Row #7's gate (Level 5). |
| B8 | Changing the search model or the browser model | Search stays on the committed int8 MiniLM and the browser file set and its path constants do not move. | A separate Level 5 request. |
| B9 | De-duplicating the two digest maps in `config/idhazh.json` (`assist.model_digests`, `classification_encoding.model_digests`) | Two copies persist; a test asserts they are equal. | A config-contract change request (Level 5). |
| B10 | The spaCy text-analysis service (`services/text_analysis/spacy`) | Nothing to remove: its lock carries no `torch` or `transformers`, and the configured pipelines are the small, medium and large English models (convolutional, not transformer). | A config change to a transformer pipeline would add both libraries to that service; that change would carry its own port. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Delivery

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Make optional steps fail alone | - | A | DONE | cuddly-potato | - | App session `32eef068-072f-42a5-a4eb-990ca4eaa472`; branch `row-1-optional-steps-fail-alone` |
| C2 | 2 | Name the vector helpers for what they answer | 1 | B | DONE | super-spork | - | App session `dcbacc86-b2e6-4ec5-9015-81b48df82a30`; branch `row-2-name-vector-helpers` |
| C3 | 3 | Declare the search-encoder group and contracts | - | C | DONE | fantastic-chainsaw | - | App session `a5b221d1-5474-45d3-8306-a390d5b0453e`; branch `row3-search-encoder-contracts` |
| C4 | 4 | Serve search vectors from their own process | 3 | C | DONE | friendly-system | - | App session `87116133-2531-456e-9124-73e491157afd`; branch `row-4-serve-search-vectors` |
| C5 | 5 | Run a command under the search encoder | 4 | C | DONE | urban-fishstick | - | App session `ee283bb8-6007-48fc-90a7-0fb238bcb9b0`; branch `row-5-run-under-search-encoder` |
| C6 | 6 | Call the search encoder from Python | 2, 5 | D | DONE | probable-couscous | - | App session `00a721fe-76a2-419a-bf8c-d942fa1eb268`; branch `row-6-python-search-encoder-client` |
| C7 | 7 | Measure the TypeScript encoder against the Python one and the committed vectors | 6 | E | DONE | stunning-train | - | App session `df954803-2c14-4334-ab21-317c4a7388b0`; branch `row-7-encoder-parity-measurement` |
| C8 | 8 | Define the work-shard runtime once | - | F | DONE | expert-chainsaw | - | session |
| C9 | 9 | Extract the selected-articles assembler from the planner | - | G | DONE | reimagined-enigma | - | 27c8df36-5df0-4c08-90fa-556454329310 |
| C10 | 10 | Plan given pages with the planner's own code | 9 | G | DONE | effective-meme | - | App session `e2843a5f-8e98-4351-b9a1-2ae36f80ed22`; branch `plan-given-pages` |
| C11 | 11 | Retire the Python hand tools that fetch pages | - | H | DONE | probable-parakeet | - | session |
| C12 | 12 | Plan the pipeline tests' pages with the script | 10 | G | DONE | probable-umbrella | - | App session `44ce4372-061e-48cb-807a-0688b189ab46`; branch `row-12-pipeline-tests-plan-step` |
| C13 | 13 | Run the pipeline tests on the shared work-shard runtime | 8 | F | DONE | sturdy-system | - | App session `6fef31bb-344a-4ffc-b07a-c45d7d59965c`; branch `row-13-pipeline-tests-shared-runtime` |
| C14 | 14 | Retire the Python fetcher and drop protego | 11, 12 | H | DONE | miniature-meme | - | App session `f3d8c9bd-e80e-49a6-b418-ca509facd87b`; branch `row-14-retire-fetcher-drop-protego` |
| C15 | 15 | Encode article tags and coherence through the search encoder | 1, 2, 6, 7, 8, 13 | I | DONE | congenial-dollop | - | branch `digest-tags-coherence-typescript` |
| C16 | 16 | Write published search vectors through the search encoder | 7, 15 | I | PENDING | - | - | - |
| C17 | 17 | Delete the in-process encoder, onnxruntime and tokenizers | 14, 15, 16 | I | PENDING | - | - | - |

Rows that name the same file do not run together whatever their group says: a row is ready when its `Depends-on` are `DONE` and its `Files touched` list is disjoint from every row in flight.

## 2. Row #1 - Make optional steps fail alone

### Row #1 - Make optional steps fail alone

- **Level:** 2 - behaviour changes where backfill, the canary-day builder and the classification callers already depend on it; no persisted payload changes.
- **Scope:** One named edge catches any `Exception` from an optional step, records it once and drops that step for the rest of the process, and the principles page says why.
- **Files touched:**
  - New: `backend/idhazh/run_optional_step.py`.
  - Edit: `backend/idhazh/assemble.py`, `backend/idhazh/classification.py`, `backend/idhazh/evals/score.py`, `backend/idhazh/stages/assemble.py`, `backend/idhazh/stages/work.py`, `backend/utilities/build_canary_day.py`.
  - Tests: `backend/tests/test_assemble_embeddings.py`, `backend/tests/pipeline/test_desk_field.py`.
  - Docs: `docs/concepts/principles.md`, `docs/concepts/classification.md`, `docs/concepts/summary-metrics.md`, `docs/reference/agent-notes/git-and-github.md`.
- **Acceptance gates:** Local: `ruff check .` and `mypy`; confirm with `npm run test:changed -- --list` from `frontend` that the backend group is selected; run the two named test modules with `pytest -n 0` only to debug. CI: the full merge-candidate suite. Search `_ENCODER_RUNTIME_FAILURES`, `_encoder_failure_types`, `_onnx_runtime_failures`, `_failure_reason` and `runtime_failures` across `backend/` and `docs/` and confirm no match survives outside history.
- **Oracle:** A fake encoder whose `encode` calls a function a real module lacks (a real `AttributeError` with planted text), driven through `stage_assemble` on a real fixture day: every planned item publishes, the day's `embeddings` is absent, and exactly one warning record names the step, `AttributeError`, an `idhazh` `module:line` and each declared distribution, with the planted text in neither the log nor the annotation. The same fake, parametrised over `to_eval_row(encoder=...)` and over the tags step, drops only that step. It cannot settle whether a real third-party release fails this way or how the annotation renders on the Actions page.

Table D - Decisions, row #1

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | The edge is `OptionalStep(name, *, distributions=())` with `attempt(call, *, otherwise)` and a `dropped` flag, in `run_optional_step.py`, whose one question is what a run does when a step no summary needs raises. It catches `Exception` only, around the third-party call and the parsing of its answer; our own checks of that answer (width, count) stay outside it and still fail. Stages that must still fail are untouched: our contracts and config, the sanitiser, the trust boundary, day validation, ledger writes and `backfill-vectors`. | Fowler |
| D2 | The record is one `LOG.warning` and one `::warning title=<step> dropped::` line on stderr, built with `escaped_property` and `escaped_data` from `event_lines`. It holds the step, the exception type and `module:line` from `cause_of`, and `package=version` pairs, and never the exception text (Guardrail #11). It is written once per step per process and the step then stays dropped: a dead service would otherwise cost one timeout per article inside a 6 h job (Guardrail #2). | Fowler |
| D3 | Each step lists the distributions its call uses beside the call (today `onnxruntime`, `tokenizers`, `numpy`) and `importlib.metadata.version` resolves them, `absent` when missing. Versions are not read from the traceback: the incident's only frame was our own. Once the encoder leaves Python the list is empty and the service's response identity carries its versions. | Fowler |
| D4 | Three call sites: `build_embeddings`; the classification encoder calls, where every `except` that names expected encoder failures becomes one `article-tags` step and the failure tuples and `_failure_reason` go, with `ClassificationContext` carrying the step in place of `runtime_failures`; and coherence in `evals/score.py`, which has no catch today, so one failing call fails the shard. The step instance lives with each step's owner. | Fowler |
| D5 | `stage_assemble` takes an optional `encoder` (None builds the production one, as `stage_backfill_vectors` does) so the behaviour test sits at the object `build_embeddings` receives; that seam survives the move to a service. `build_canary_day.py` refuses when `build_embeddings` answers None, because the edge would otherwise turn a broken encoder into a vector-less fixture day. `stage_backfill_vectors` already fails on None or a short set and needs no change. | Fowler |
| D6 | The principles page gains a third paragraph in section 7, after the paragraph that ends "both beat loud and empty-handed": a stage no summary needs fails alone, for any cause, and records why; a list of expected failures is a guess about the next release. Last Updated moves. The classification, summary-metrics and agent-notes pages that describe the old narrow catches are reworded to match. `CLAUDE.md` is not edited. | Fowler |

Table E - Rejected alternatives, row #1

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | A list of expected exception types at each site (today's shape) | Each site guesses, and the next release raises another type; the escape fails the day. | Keeping the lists current: count how many escapes the last three dependency releases caused to price it. | Fowler |
| E2 | A global registry of optional steps | A module every stage imports, hiding which stage owns which failure. | One cross-stage import and a registry test; take it only if a third consumer of the records appears. | Fowler |
| E3 | Catching `BaseException` | It would swallow interrupts and cancellation. | A run that cannot be stopped; no measurement prices that. | Fowler |
| E4 | Putting the exception text in the record | A library's message can carry fetched text (Guardrail #11). | A sanitiser for arbitrary library messages, one more control to keep correct. | Fowler |
| E5 | A record per failed call | The CI platform caps annotations per step and a shard has many items. | Count annotations a failing shard would emit against that cap on one dispatch. | Fowler |

## 3. Row #2 - Name the vector helpers for what they answer

### Row #2 - Name the vector helpers for what they answer

- **Level:** 2 - a structural move with many importers; no behaviour changes.
- **Scope:** Move the pure vector helpers out of `embed.py` into two files whose first sentences name their questions, so the runtime that leaves later takes only runtime code with it.
- **Files touched:**
  - New: `backend/idhazh/pack_vectors.py` (how a unit vector is stored as bytes and read back: `quantise`, `dequantise`, `to_base64`, `from_base64`, `vector_bytes`, `cosine`, `DIMENSIONS`, `DTYPE`, `VECTOR_SCALE`, `EMBEDDER_ID`), `backend/idhazh/choose_searchable_text.py` (which text of an item is searched and whether it is worth a vector: `text_for`, `readable_share`, and `is_readable(text, min_readable_letter_share)`, the pure readability test that `Embedder.readable` calls).
  - Edit: `backend/idhazh/embed.py`, `backend/idhazh/assemble.py`, `backend/idhazh/evals/retrieval.py`, `backend/idhazh/stages/backfill_vectors.py`, `backend/utilities/build_canary_day.py`, `backend/utilities/token_budget.py`, `frontend/src/lib/assist/encoder.ts` (a comment that names the file that holds the identifier).
  - Tests, imports only: `backend/tests/test_embed.py`, `backend/tests/test_search_index.py`, `backend/tests/test_backfill_vectors.py`, `backend/tests/test_assemble_embeddings.py`.
  - Docs: `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md`.
  - Searched and left alone, because each match names only the runtime that stays until Row #17: `backend/idhazh/classification.py`, `backend/idhazh/cli.py`, `backend/idhazh/evals/embedding_metrics.py`, `backend/idhazh/stages/assemble.py`, `backend/idhazh/stages/work.py`, `backend/tests/test_embedding_metrics.py`, `docs/concepts/config/appearance.md`.
- **Acceptance gates:** Local: `ruff check .` and `mypy`. CI: the full suite. The importer list comes from a search of `backend/`, `frontend/`, `docs/`, `.github/` and `tools/` for `idhazh.embed`, `from idhazh import embed`, `embed.py` and each moved name; each match that names a helper this row moved is repointed or reworded here, and a match that names the runtime stays until Row #17.
- **Oracle:** The five test modules pass; four of them change only their imports, and `test_embedding_metrics.py` imports only the runtime and is untouched. The row is a move and a rename, so the check passes at both ends by design; what can still fail is an importer left on a name that moved. `mypy` over `backend/` catches a Python one (`embed.py` still imports `EMBEDDER_ID` for its own path, so only `mypy` refuses a stale import of it) and the search catches a document or a comment. It settles no behaviour.

Table F - Decisions, row #2

| Id | Decision | Authority |
| --- | --- | --- |
| F1 | Move before the client lands, in one structural commit: the helpers keep their bodies and names. `EMBEDDER_ID` travels with the vector wire format because it is the payload block's identity, not a runtime fact. | Fowler |
| F2 | `embed.py` keeps only what runs the model (`Embedder`, `EncoderOnFirstUse`, `encoder_if_committed`, the session and tokenizer builders, `encode_texts`) until Row #17 deletes it. | Fowler |

Table G - Rejected alternatives, row #2

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Leave the helpers in `embed.py` and delete the runtime functions later | The file would then answer two questions and its first sentence stop being true; every later row would edit a file every importer reads. | One mixed file edited by Rows #6, #15, #16 and #17, with the merge conflicts that implies. | Fowler |

## 4. Row #3 - Declare the search-encoder group and contracts

### Row #3 - Declare the search-encoder group and contracts

- **Level:** 3 - the shared listener map, its version ladder and a new route family cross two subsystems.
- **Scope:** Declare the `search-encoder` listener group, its settings file and every Zod contract of the search process before any logic reads them.
- **Files touched:**
  - New: `config/text-encoder/search-settings.json`, `services/text-encoder/src/declare-search-contracts.ts`, `services/text-encoder/test/search-contracts.test.ts`.
  - Edit: `config/hono-server.json`, `services/serve-pipeline-apis/src/declare-api-identity.ts`, `services/serve-pipeline-apis/src/load-settings.ts`, `services/serve-pipeline-apis/test/listener-settings.test.ts`, `services/text-encoder/package.json` (the `test` script lists its files by name, so it gains `test/search-contracts.test.ts`; without that the CI job would never run the oracle).
  - Docs: `docs/reference/serve-pipeline-apis.md`, `docs/reference/api-routing.md`.
- **Acceptance gates:** Local: `bun run --cwd services/serve-pipeline-apis check`, `bun run --cwd services/text-encoder check`, and the named tests `test/listener-settings.test.ts` and `test/search-contracts.test.ts` run with `bun test` only to debug; confirm the text-encoder CI job is selected with `node frontend/scripts/test-scope.ts --ci` run with `BASE` and `HEAD` set (`npm run test:changed -- --list` names only the local suites). CI: the existing frozen installs and full suites; the text-encoder job runs the new test through the package's `test` script.
- **Oracle:** The listener-settings test accepts every older map version unchanged (each still parses and cannot name the new group) and accepts the new map; the contract test generates the OpenAPI document the schema route will serve from the Zod schemas (no OpenAPI file is committed) and rejects an unknown field, a `max_tokens` outside 3 to the model's position capacity, a pooling or normalisation value the loader does not implement, and an unequal pair of digest maps in `config/idhazh.json`. It cannot settle that the process runs.

Table H - Decisions, row #3

| Id | Decision | Authority |
| --- | --- | --- |
| H1 | The search encoder is its own process in the text-encoder package under its own listener group, not a family in the Gemma process. The Gemma process is required (about 1.12 GB prepared) and search is optional (23 MB, committed); in one app a single failure sets `failed` and every work route answers 503, so an optional failure could stop clustering, the opposite of Row #1. Gemma's startup, binding and health are hand-copied into the cluster service under a named test, so making Gemma optional is itself a Level 3 change. | Fowler |
| H2 | The host's version ladder advances one step: a new version (`2026-12-17`) and one-line changelog in `declare-api-identity.ts`, the previous-map readers in `load-settings.ts` keep their own groups (the `2026-12-16` map becomes one more reader) and older maps cannot start the search encoder - the shape the faithfulness-scorer group took. The listener is `127.0.0.1:8798`, the next committed port (8798 and 8799 appear in no address anywhere in the repository), with no supervision override: the shared 30 s, 10 s and 5 s waits apply until a measured start asks for more. | Fowler |
| H3 | One new file holds every contract: the dated route `POST /api/2026-12-17/encode-search-texts` with its health and schema routes; the request `{texts[1..max_texts], max_tokens}` with `max_tokens` from 3 (`[CLS]`, one token and `[SEP]`) up to the model's own `config.json` position capacity (read through a declared projection that also requires its `hidden_size` to equal the width), so both Python knobs stay where they are; the response `{version, encoder, results, work}` declaring its own 384-wide result (the Gemma `TextResult` fixes 768) and reusing `EncoderWork`, the error codes and only the `EMPTY_TEXT` and `TEXT_TOO_LARGE` skip codes, because truncation replaces refusal and the process has no work budget; its own version constant and `current_only` meta with a one-line changelog. | Fowler |
| H4 | Identity reads the existing `classification_encoding` block of `config/idhazh.json` through a narrow read projection (non-strict, so the owner may add keys; asset directory, model and tokenizer file names, dimensions, model id, pooling `attention-mask-mean`, normalization `l2`, digest map) that also reads `assist.model_digests` and refuses a pair that differs, so the process cannot start when the browser and classification manifests disagree about the weights. No third digest list is added. One test, named for the Python contract file, parses the real committed `config/idhazh.json` through the reader and refuses copies with another pooling, normalization or width; Pydantic validates the same bytes in the backend gate, and any edit to that file or to `backend/idhazh/contracts/` selects the text-encoder CI job. Startup refuses a pooling or normalisation the loader does not implement. | Fowler |
| H5 | Runtime versions are recorded in the response identity and never refuse a start; parity is measured (Row #7), not pinned. | Fowler, Carmack |
| H6 | `search-settings.json` holds `max_texts`, `max_text_chars`, `max_queued_requests`, `request_timeout_ms`, `max_body_bytes`, `max_response_bytes`, `lease_bytes`, `graph_optimization_level` (the engine's full level, `all`, which is the arithmetic of the committed vectors) and `logging.level`, plus the version stamp every settings file carries. The schema requires every key and the committed file ships a working value for each (Guardrail #6): 32 texts, 65536 characters, 8 queued requests, 120000 ms, 1 MiB each way and a 32-byte lease. They are labeled estimates that mirror the text encoder's request bounds, the scorer's queue and wait, and the digest's batch of 16; a measured run moves them in the file with no source edit. There is no body-read timeout knob: the request body is read and validated before a request takes a queue place, so `request_timeout_ms` bounds it. | Fowler, Carmack |
| H7 | The binding the wrapper hands a caller is JSON in `IDHAZH_SEARCH_ENCODER_BINDING` carrying the lease, identity and limits and no origin; the caller takes the address from the committed `listeners["search-encoder"]` only (Guardrail #11). The limits are `max_texts`, `max_tokens` (the model's position capacity, the largest cap a request may name), `request_timeout_ms` and `max_response_bytes`; the identity says what the vectors are (model id, width, pooling, normalization, weights digest, graph level, runtime versions) and names no cap. | Fowler |
| H8 | What the contract hands to later rows. Row #4 reads and validates the request body before a request takes a queue place, then opts out of the idle timeout (the listener's 30 s cutoff is shorter than a queued wait), takes the cap ceiling from the `config.json` it hash-verified and emits only the `EMPTY_TEXT` and `TEXT_TOO_LARGE` skips. Row #6 mirrors those two skip codes and `limits.max_tokens`, and compares `weights_sha256` with `classification_encoding.model_digests[model_file]`. | Fowler |

Table I - Rejected alternatives, row #3

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | A third family inside the Gemma process | One failure would stop clustering; Gemma's startup contract is hand-copied elsewhere. | A refactor that makes Gemma optional plus the cluster service's copy and its named test. | Fowler |
| I2 | A new package | A second lock file for a 23 MB model. | One `bun.lock` and an install step in every job that wants it; measure install seconds on one runner. | Fowler |
| I3 | Mounting the routes on the machine listener | `services/text-encoder` already depends on `host-probes`, so it is a package cycle, and `onnxruntime-node` would install in every job that starts the machine listener. | Moving the encoder under host-probes and measuring the extra install bytes and seconds across every job. | Fowler |
| I4 | Reusing `/encode-texts` | It serves the 768-wide Gemma model, refuses long text and loads a 1.12 GB default; serving other vectors from it changes the published model. | A Level 5 model change. | Fowler |
| I5 | A width-parametrised `TextResult` factory in the Gemma contract | Two users do not earn a factory, and it is a structural edit to a live contract outside this row's files that no next behaviour needs. | One exported factory in `declare-encoder-contracts.ts` and a byte comparison of the Gemma OpenAPI before and after. | Fowler |

## 5. Row #4 - Serve search vectors from their own process

### Row #4 - Serve search vectors from their own process

- **Level:** 3 - a new native service process and route family.
- **Scope:** Serve 384-wide search vectors from a new process in the text-encoder package, on the committed model and the contracts Row #3 declared.
- **Files touched:**
  - New: `services/text-encoder/src/load-search-config.ts`, `services/text-encoder/src/load-search-model.ts`, `services/text-encoder/src/encode-search-texts.ts`, `services/text-encoder/src/queue-search-requests.ts`, `services/text-encoder/src/create-search-app.ts`, `services/text-encoder/src/create-search-event.ts`, `services/text-encoder/src/read-search-startup.ts`, `services/text-encoder/src/serve-search-encoder-api.ts`, `services/text-encoder/test/search-encoder.test.ts`, `services/text-encoder/test/serve-search-encoder.ts` (a test listener on an ephemeral port that prints its origin and lease, for the Python suite).
  - Edit: `services/text-encoder/package.json` (the `test` script's file list and a `test:search-model` script), `docs/architecture/text-encoder.md`, `docs/how-to/run-the-gates.md`.
- **Acceptance gates:** Local: `bun run --cwd services/text-encoder check`; `bun test test/search-encoder.test.ts` from `services/text-encoder` only to debug (the model is committed, so nothing downloads). CI: the existing `text-encoder` job runs it through the package's `test` script.
- **Oracle:** The real committed model through the real route: (a) a text encoded alone and inside a batch of different neighbours returns byte-equal vectors; (b) a text past the request's cap is truncated at the cap and its token sequence still ends in the separator token; (c) every vector is 384 wide and unit length; (d) one request is admitted while a second waits in order, and a request past `max_queued_requests` is refused BUSY; (e) the two punctuation-boundary strings tokenise to the ids the browser produces. It does not settle agreement with the Python encoder or the reader's tokenizer over real text; Row #7 does.

Table J - Decisions, row #4

| Id | Decision | Authority |
| --- | --- | --- |
| J1 | The loader uses Transformers.js, as the service already does, and not raw `onnxruntime-node`: `pipeline()` forwards `session_options` unchanged, so the process runs one intra-op thread, one inter-op thread, sequential execution and the graph level from settings. Per sequence it calls the tokenizer, makes one model call, then applies the library's mean pooling over the attention mask and L2 normalisation. | Carmack |
| J2 | Truncation is the tokenizer's own, padding off, at the request's cap. The reader's `model_max_length` assignment throws in the 4.3.2 library, and that version's truncation slices to the cap and drops the closing separator Python's tokenizer keeps, so the loader restores it: a sequence at the cap ends in the separator id. On a Windows laptop reading of 17Dec (3,838 December items, one thread) the unrepaired ids matched Python on about half the texts and the repaired ids on all of them, because about half of December's items sit at the cap; Row #7's first statistic re-proves it on the runner. | Carmack |
| J3 | One sequence per forward pass, no padding, never batched: the dynamically quantised graph reads its activation scale from the tensor it is given. | Fowler |
| J4 | A bounded FIFO waits behind the running forward; BUSY only past `max_queued_requests`. The Gemma and verifier apps keep refusing. A refusal plus Row #1's drop would make which articles get semantic tags depend on timing, so a pipeline test could pass while testing less. | Fowler |
| J5 | Empty text and text past `max_text_chars` are in-band skips; no other valid input is refused. | Fowler |
| J6 | Events are `search-encoder.lifecycle` and `search-encoder.request` on the shared structured stderr stream with trace context, never text, vectors, leases or paths. No Task Performance receipt: the work runs inside the caller's measured task, and a receipt would add a ledger task kind, a persisted contract. | Fowler |
| J7 | At start the process hashes the model file and reports `weights_sha256` in its identity; the Python client compares it with the committed digest (Row #6). | Fowler |
| J8 | The guarantees `backend/tests/test_embed.py` carries for the Python arithmetic move here as real tests: batch independence, no padding, truncation at the cap, identical twice, width, one thread, two concurrent requests, and the two punctuation-boundary strings that must keep the browser's token ids. | Fowler |
| J9 | `test:search-model` runs only the model-backed oracles (a), (b), (c) and (e), so a job can prove the committed model loads and answers before it wraps a command in the process; the full suite stays on the `text-encoder` CI job. | Fowler |

Table K - Rejected alternatives, row #4

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Raw `onnxruntime-node` with the `tokenizers` package | A second tokenizer implementation unlike the reader's; the library path holds the arithmetic once repaired. | Run Row #7's token-id statistic on both tokenizers and compare their misses. | Carmack |
| K2 | Padding or batching to save calls | Padding and batching moved vectors by about 1e-2 per component (see the on-device encoder page). | Re-measure on the runner with Row #7's instrument. | Carmack |
| K3 | Client retry on BUSY | A second timing policy, still racy. | Count BUSY answers a two-shard pipeline test draws on one dispatch. | Fowler |
| K4 | One listener per shard | A committed port per shard, or a destination outside committed config, and one model load per shard. | Price the loads on one runner: seconds and resident memory per process. | Fowler |

## 6. Row #5 - Run a command under the search encoder

### Row #5 - Run a command under the search encoder

- **Level:** 3 - a supervised process lifetime and a binding handed across processes.
- **Scope:** A task wrapper starts the search process, verifies it, hands a caller its binding through the environment and runs the caller's command, with an opt-in flag that runs the command without an encoder when the process cannot start.
- **Files touched:**
  - New: `services/text-encoder/src/run-search-encoder-task.ts`, `services/text-encoder/src/supervise-search-encoder.ts`, `services/text-encoder/test/search-encoder-task.test.ts`.
  - Edit: `services/text-encoder/package.json`, `docs/architecture/text-encoder.md`, `docs/reference/serve-pipeline-apis.md`.
- **Acceptance gates:** Local: `bun run --cwd services/text-encoder check`; the named test only to debug. CI: the `text-encoder` job.
- **Oracle:** A real child command under the wrapper sees `IDHAZH_SEARCH_ENCODER_BINDING`; a request carrying the lease succeeds and one without it is refused; with `--allow-unencoded` and a process that cannot start (an asset directory that does not exist) the command runs once without the variable and one failure event is written; a command that already ran is never run again. It cannot settle behaviour on a hosted runner, which Row #15 observes on the next digest run that wires it.

Table L - Decisions, row #5

| Id | Decision | Authority |
| --- | --- | --- |
| L1 | The wrapper copies the shape of the faithfulness task: a supervised child, readiness verified with the listener map's supervision values, the binding exported in the environment, the caller's exit code passed through. A flag would reach the launcher and not the several `idhazh work` children a pipeline-test runner starts. | Fowler |
| L2 | `--allow-unencoded`: a start that fails before the caller runs runs the caller without the variable and emits one event; if the caller already finished its exit code returns and it is never rerun. The work, canary and assemble jobs pass it. `backfill.yml`, the pipeline tests and the canary-day builder do not, because they must fail rather than test or build less. | Fowler |
| L3 | A caller that already carries the binding variable is refused. | Fowler |

Table M - Rejected alternatives, row #5

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Append `--encoder-binding <file>` to the command, as the Gemma wrapper does | It reaches the launcher, so every Python entry point behind `measure` would need a pop function and every child would need the path. | Count the entry points that start an encoder user (work, assemble, backfill, canary builder, hand tools) and add the flag to each. | Fowler |
| M2 | A preset switch on `run-text-encoder-task.ts` | It couples the search process to Gemma's recording, startup and health shape. | The refactor that makes Gemma optional (Row #3's H1). | Fowler |

## 7. Row #6 - Call the search encoder from Python

### Row #6 - Call the search encoder from Python

- **Level:** 3 - a Python contract copy and a test dependency on a native listener.
- **Scope:** A thin Python client reads the committed address and the binding, sends bounded requests and returns vectors, with no caller switched.
- **Files touched:**
  - New: `backend/idhazh/ask_search_encoder.py`, `backend/idhazh/contracts/search_encoder_binding.py`, `backend/tests/support/search_encoder_service.py`, `backend/tests/test_search_encoder_client.py`, `backend/tests/contracts/test_search_encoder_binding.py`.
  - Edit: `.github/workflows/ci.yml` (job `gates`: install the text-encoder package for the Python tests), `backend/tests/conftest.py` (the two fixtures the client test and the contract test share: one lazy listener per worker, and `real_search_encoder`), `docs/how-to/run-the-gates.md`, `docs/architecture/text-encoder.md`.
- **Acceptance gates:** Local: `ruff check .` and `mypy`; the new tests need Bun and `bun install --frozen-lockfile --cwd services/text-encoder` and run only to debug. CI: the full suite with the added install step.
- **Oracle:** Against the real test listener from Row #4: the client returns 384-wide unit vectors for ordered texts and splits a batch larger than `max_texts` into several requests; a query retrieves the item it is about, an unrelated query scores lower, and the ranking survives `quantise` (the ranking guards `test_embed.py` carries today); it raises `SearchEncoderError` on a refusal, a skipped text and an answer past its byte bound; against a loopback listener that stays silent or plays one fixed answer back (the real process can be made to do neither) it raises `SearchEncoderError` on a timeout and on an answer that is not usable, and never lets one surface as `ValueError`; it compares the process's `weights_sha256` with the committed digest and raises `ValueError` when the client is built, outside the edge, on disagreement; an environment value naming another address changes nothing, and not even the test seam can name a host past loopback. The Python copy of the binding and the Zod schema agree on a real listener's identity. It cannot settle parity with the Python encoder.

Table N - Decisions, row #6

| Id | Decision | Authority |
| --- | --- | --- |
| N1 | The address comes only from the committed `listeners["search-encoder"]`, as `source_text_client` does; the lease, identity and limits come from `IDHAZH_SEARCH_ENCODER_BINDING`. An absent binding raises on first use, inside Row #1's edge. | Fowler |
| N2 | `SearchEncoderError` is a `RuntimeError`, for the reason `SourceTextError` is: callers that treat `ValueError` as bad input would take a missing process for a bad article. | Fowler |
| N3 | The cap is a constructor argument: `assist.max_tokens` for search vectors, coherence, backfill and the retrieval tool, `classification_encoding.max_tokens` for tags. Both knobs stay where they are. | Fowler |
| N4 | A skipped text raises: the Python path always returned one vector per input and its callers rely on it. | Fowler |
| N5 | A lazy, non-autouse pytest fixture starts the real listener once per worker, as the source-text one does, with a `use_test_listener` seam. Tests where the model is not under test drive the `Encoder` protocol with a recorded answer: real vectors keyed by exact text that raises on any other text. | Fowler |
| N6 | The `gates` job installs the text-encoder package; a test that needs it fails with the install instruction and never skips. | Fowler |
| N7 | The client reads the binding when it is built, and every check of our own side raises `ValueError` there, outside Row #1's edge: committed config that cannot be read, a binding that is not the copied shape (its message never prints the lease), a `weights_sha256` that is not the committed digest, a cap outside 3 to `limits.max_tokens`. Only a missing process raises `SearchEncoderError`, at the first `encode`. Handed to Rows #15 and #16: the position is the caller's, so each proves it with a binding of other weights that makes its stage raise `ValueError` with no drop recorded. | Fowler |
| N8 | The binding is copied whole and closed. An answer, a result and a refusal are copied as the fields Python reads, so the owner can add a field without breaking a caller. The two named tests compare each model with the schema a real listener serves and name the kinds of result, so a third kind fails CI before it fails a run. | Fowler |

Table O - Rejected alternatives, row #6

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | An environment value for the address | Article text goes only where a committed value sends it (Guardrail #11). | A control other than a reviewed diff; none is proposed. | Fowler |
| O2 | An in-process fake encoder in every test | The guarantee under test would not run. | The tests it hides: price by listing which assertions need real vectors. | Fowler |
| O3 | Compare the digest at the first request, or in a verify method each caller must call | Inside the edge the comparison is swallowed and a process serving other weights reads as "no vectors today"; a method one call site forgets lets other weights write vectors into closed days. | A call and a test at every site: the tags, coherence, assemble, backfill, canary-day builder and retrieval callers. | Fowler |

## 8. Row #7 - Measure the TypeScript encoder against the Python one and the committed vectors

### Row #7 - Measure the TypeScript encoder against the Python one and the committed vectors

- **Level:** 5 - the row ends in a user decision before any published vector changes writer.
- **Scope:** Run one paired measurement on one `ubuntu-latest` job, alone on the runner, record its single current reading, and hand the user the decision.
- **Precondition:** Rows #5 and #6 are merged and a closed UTC day exists whose runs all started after the Python tokenizer 1.x change merged. Read that day's run manifest for its start times: the first such day is the first UTC day whose earliest run started after the merge, and it is closed from 00:00 UTC the day after.
- **Files touched:**
  - New: the router `backend/utilities/measure_encoder_parity.py` and the modules it composes, one question each (`account_for_coverage.py`, `check_arm_reproduces_itself.py`, `compare_summary_coherence.py`, `compare_tag_decisions.py`, `compare_token_ids.py`, `compare_vector_pairs.py`, `count_dropped_tokens.py`, `decide_dev_labels.py`, `describe_parity_run.py`, `encode_named_texts.py`, `encode_with_python_arm.py` (the whole Python arm, so Row #17 deletes a file), `encode_with_service_arm.py`, `judge_parity_readings.py`, `measure_recall_by_arm.py`, `read_named_token_ids.py`, `read_parity_inputs.py`, `read_reader_token_ids.py`, `record_parity_conditions.py`, `run_parity_at_basic_level.py`, `run_parity_at_committed_level.py`, `time_encoder_calls.py`, `write_parity_reading.py`, all under `backend/utilities/`); `frontend/scripts/tokenize-like-the-reader.mjs`; `services/text-encoder/scripts/read-search-token-ids.ts` (the route answers a token count and never ids, so the service's ids are read from the loader the route calls); `docs/reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md`.
  - Tests: `backend/tests/test_measure_encoder_parity.py`, `backend/tests/test_measure_encoder_parity_arms.py`, `frontend/scripts/tests/tokenize-like-the-reader.test.mjs`.
  - Edit: `frontend/package.json` (the `test:tooling` list names the new test), `docs/architecture/text-encoder.md`.
  - The measurement is dispatched from a branch that is never merged; its workflow is not a file of this row.
- **Acceptance gates:** Local: `ruff check .` and `mypy`; `pytest -n 0` over the two new backend test modules (they need Bun and the frozen installs of `services/text-encoder` and `services/feed-ingest-plan`); from `frontend`, `node --test scripts/tests/tokenize-like-the-reader.test.mjs`; `bun run --cwd services/text-encoder check`. CI: the full suites. The measurement itself runs on the runner: it writes a benchmark page, commits no data and is not a merge gate. Read the page and Table R; the decision goes to the user whatever the page says (Table Q, Q7).
- **Oracle:** The instrument reproduces itself: each arm encoding the named texts again gives identical vectors (the second pass is reversed and regrouped, because a repeat in the same grouping would repeat a batching error exactly; it covers the named day's texts, the boundary strings and every text a list cites, and one mismatch extends it to every text the arm encoded, and a planted encoder that pads a batch fails it); every statistic carries the keys it was named and the keys it read or set aside with a reason, so a count short of the named inputs' size is reported and a coverage that does not add up stops the run; and the P-against-C floor and T-against-P are read over one list of keys. Table P's thresholds are not part of the oracle: they shape the recommendation, and the reading is recorded and delivered to the user whether they hold or not (Q4, Q7). It cannot settle other CPU classes (AVX2 against AVX-512 integer kernels), the reader's WASM kernels or a future engine version, and its recall figure is a lower bound because the labels were pooled from an index that saw under half the corpus.

Table P - Statistics, row #7

| Id | Statistic | Baseline | Threshold (an estimate the user may overrule) | Role |
| --- | --- | --- | --- | --- |
| P1 | Token ids of the TypeScript encoder (T) and of Python (P) against the reader's tokenizer, over every named text; the reader's library (3.8.1) cuts a long text at the cap without the closing separator that T and P keep, so both miss the reader on every text at the cap and the instrument sorts that difference from any other | P against the reader: its own misses | Zero T-against-P misses, and T-against-reader no worse than P-against-reader | Decides |
| P2 | Worst cosine and worst byte delta between T and P on the named day | The same pair statistics for P against the committed bytes (C), the host-and-time noise floor; if that pair is byte-clean, the int8 grid | T-against-P no worse than P-against-C; if P-against-C is clean, at most one int8 step (1/127) on at most 1% of vectors | Decides |
| P3 | Recall at the slot count over the 60 labelled queries on their six days, query vectors from P held fixed | Recall of the P-made corpus, of the committed corpus and of two mixed corpora in which alternate days use T-made vectors (T on days 1, 3 and 5, then on days 2, 4 and 6), shown beside; every answer that moved is listed with its gap to the floor and to the last slot | The T-made corpus finds no more than two fewer answers than the P-made one (2 of 297, about 0.01 of the answers), and each mixed corpus is no worse than the lower of the two | Decides |
| P4 | Tag decisions for the four comparison groups (sections, lenses, events, entities) over the dev split, each arm encoding its own targets, with the production decision code; a decision is one (article, group) outcome, so 312 articles give 1,248 decisions | Decisions from P | At most 1% of decisions flipped (12 of 1,248); every flip is listed with its score gap beside, the per-target cells that differ are listed with both scores and their gap to the threshold, and the reading counts the decisions that sat within the arms' largest score gap of a threshold | Decides for tags |
| P5 | Byte-identical share, median cosine, top-10 neighbour lists, and from one untruncated Python pass the share of items cut at each cap (128, 160, 192, 224, 256, 320, 384, 448 and 512, a text counting as cut when its length with both special tokens is past the cap) and the dropped-token distribution, reported for the named day, the six days and the dev split apart | P against C | None | Diagnostic |
| P6 | T at the engine's basic graph level against P at basic: byte-identical share, plus P3 and P4 recomputed for the basic-level T-made corpus; and milliseconds an item at the full level against basic on one runner | A laptop probe found all four runtime-and-version pairs identical at basic, and about 27% of bytes flipping between basic and full inside one version; speed unmeasured | None; it prices option R4 | Diagnostic |
| P7 | Coherence of the named day's published summaries, per item: the value in the day's committed eval rows (C), a Python re-encode of the published summary (P) and the service (T), each split into sentences by the production splitter; a published item is joined to the eval row whose `output_digest` equals the digest of its own words (the latest `scored_at` where several do), and a row scored on other words is set aside and counted | P against C, per item; if the published text does not reproduce C within a Python re-encode's own spread, the floor is wide and the page says so | The largest per-item T-against-P difference no wider than the largest per-item P-against-C difference; with fewer than 30 eligible items the reading is thin and decides nothing | Decides for coherence |

Table Q - Decisions, row #7

| Id | Decision | Authority |
| --- | --- | --- |
| Q1 | Four named inputs, none a walk (Guardrail #12): the items of the first closed day written wholly after the tokenizer change (the day before it would put a tokenizer change inside the noise floor; a December day holds 474 to 624 items) together with that one day's committed eval rows for P7; the 60 labelled queries in `tests/fixtures/search/retrieval-queries.json` (297 labelled answers) and the six days they name (2,237 items, 2,235 with a vector); the 312 articles of the dev split `corpus/reference-dataset-1/splits/dev.txt`, whose long bodies are cut at the cap, with its labels and the test split untouched and the directory `corpus/reference-dataset-1/` (the articles sit beside the split, so the one path is not enough) added to the sparse checkout; and the two punctuation-boundary strings that `backend/tests/test_embed.py` holds today and Row #4 carries into the text-encoder test. Size the job from their texts: about 6,300 encodes an arm at the committed graph level (5,906 search texts: the day, the six days, the boundary strings and about 3,200 summary sentences; and 360 dev texts: 312 articles and 48 targets) and about 6,700 in the basic-level phase. At an estimate of 140 ms a text that was under an hour for the job; measured on a hosted 4-vCPU runner, both phases took 6 minutes (Intel CPU) and 15 minutes (AMD CPU, with the speed passes), at 10.7 and 19.4 ms a text over the search texts and 47 ms for a full-length day text on the AMD runner. | Andre |
| Q2 | Three populations on one job: C the committed bytes, P a Python re-encode on the runner, T the TypeScript encode through the real route with int8 rounding left in the one Python `quantise`, so only the float vector differs. P against C is the floor because P runs the code that wrote C, so the gap is machine and time, which production already rotates through (a Windows re-encode matched a runner-written day on 54 of 80 vectors at median cosine 1.0). T against P isolates code on identical hardware. The runner's CPU model and flags are recorded because C records none. | Andre |
| Q3 | The reader's token ids come from the frontend's installed library run over the committed tokenizer files with `model_max_length` 256 as `loader.ts` sets it, under both Bun and Node, ids only. Whichever of T and P matches it is right. It cannot settle other engines' Unicode tables. | Andre |
| Q4 | The gate is expected to fire. On a Windows laptop reading of 17Dec (one thread; the count it quoted, 3,838 December items, does not reproduce: the tree holds 8,058 embedded items for 1Dec to 17Dec, of which 51.9% reach the 256-token cap and 51.2% are cut by it), with the service's native runtime one minor version newer than Python's, only a few percent of vectors were byte-identical, about three bytes in ten flipped by at most three quanta, and the lowest int8 cosine was 0.991; with the versions aligned no byte differed; at the basic graph level all four runtime-and-version pairs matched. The agent therefore writes the reading and sends the user the decision with the failed rows first, the reader-terms impact (counts of changed items and recomputed ids, never article text) and Table R's options. | Carmack, Andre |
| Q5 | Row #15 proceeds when P1, P4 and P7 hold; otherwise it stops and the user decides. Row #16 always waits for the user. | Andre |
| Q6 | The record is one benchmark page named for the question, with conditions (image, CPU, versions), inputs and verdicts, and the first reading's P-against-C floor written out; a re-run replaces the readings but keeps that floor. After the flip, with Python's encoder deleted, it becomes a standing T-against-C reading, re-run when the service's lock changes: measured parity in place of `onnxruntime==1.29.0` and `tokenizers>=1,<2`. A figure wider than the recorded floor is a finding handed to the user and fails nothing. | Andre |
| Q7 | The statistics are the executing agent's recommendation, never the user's go: only the user flips published vectors, re-encodes history or adds a writer field. There is no Python fallback; a dropped step degrades to no vector, as today, and a backfill repairs it. | Andre |
| Q8 | The service's vectors are reached only through the real route and `SearchEncoderClient`, under the task wrapper. Its token ids are not on the wire (the route answers a count), so they come from the loader the route calls, through `services/text-encoder/scripts/read-search-token-ids.ts`, whose reported identity must equal the running process's. | Fowler |
| Q9 | A label decision is one (article, group) outcome, so the bar is 12 of 1,248, with the cells that differ listed beside. Section and lens decisions come from the command the work stage runs and event and entity decisions from `classification.py`, taken as production code (module-private names, taken on purpose), on unquantised floats, because Row #15 swaps the encoder in the classification context and leaves them alone. | Andre, Fowler |
| Q10 | Table P's thresholds are flags of the instrument with the plan's estimates as defaults, printed beside each verdict. The reading is a JSON file of counts, keys and numbers that nothing reads back, so it declares no persisted contract. | Fowler |
| Q11 | The instrument reproduces itself over the named day's texts, the boundary strings and every text a list cites, asked again reversed and regrouped; one mismatch extends the check to every text the arm encoded, and the reading says how many it checked and never "all" unless it was. | Andre |

Table R - Options at the gate, row #7

| Id | Option | What it gives | What it costs |
| --- | --- | --- | --- |
| R1 | Keep Python for search vectors; switch only tags and coherence | No published vector changes | The in-process encoder, `onnxruntime` and `tokenizers` stay; Row #17 shrinks to what nothing else needs |
| R2 | Accept TypeScript vectors for new days and leave the archive as it is. **Recommended** | The smallest change; nothing re-encoded | Months hold two arithmetics, and the day that spans the cutover holds both in one block; P3's mixed-corpus arm says whether readers can tell |
| R3 | Accept, then re-encode every published vector once with the TypeScript encoder | One arithmetic across the archive | Rewrites committed days (Level 5), about 44,100 vectors (44,148 in the five month shards, growing by about 470 a day), of which about 98% would carry different bytes if the measured day is typical, and about 8 to 38 minutes of one hosted runner at the measured 10.7 to 52.3 ms a text (an estimate: the archive's text lengths are unknown; the earlier 1.7 h came from 140 ms a text); later version drift remains |
| R4 | Make the arithmetic version-independent on the probe: set the graph level to basic in the service (a setting, not a pin), then re-encode every published vector once | The service at basic equals Python at basic on 397 of 397 vectors on two CPU classes although its runtime is a minor release newer, as the four pairs of the laptop probe did; whether that holds for later releases is unmeasured | The same rewrite as R3; 30% of bytes flip by up to three quanta once; the service takes 10.9% longer a day text (47.1 to 52.3 ms, AMD runner); recall holds, but 16 of 1,248 label decisions flip against 12 at the committed level, over the 1% bar |

R2 is recommended because it adds nothing to maintain and, when P1, P3 and P4 hold, readers' search stays within P3's tolerance of the Python-made corpus; R4 is the answer if the user wants the best available protection against engine upgrades moving vectors and accepts one re-encode.

Table S - Rejected alternatives, row #7

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| S1 | A gate that fires on any byte difference | It always fires (26 of 80 vectors already differ across two Python hosts) and tells nothing. | One question to the user per reading, forever. | Andre |
| S2 | Overriding the service's native runtime to Python's version | An unsupported pairing, and a pin the standing preference rejects; it moves the pin and not the problem. | Measure the pairing's stability across one library release and carry an override file. | Carmack |
| S3 | Gating on cosine alone | Right for a backfill, blind to recall and tag decisions that readers see. | Drop P3 and P4; no measurement needed to price it. | Andre |
| S4 | A writer field on `DigestEmbeddings` | A persisted-contract change (Level 5); closed days are immutable, so the cutover date names the writer. | A schema version, a read-side rule and a frontend copy under both binding tests. | Andre |

## 9. Row #8 - Define the work-shard runtime once

### Row #8 - Define the work-shard runtime once

- **Level:** 3 - production workflow steps change; no behaviour changes.
- **Scope:** One TypeScript composer and one composite action define the job-local APIs a work shard runs inside, and the digest `work` job and the planted-canary job switch to them.
- **Files touched:**
  - New: `services/host-probes/src/api/run-work-apis.ts`, `services/host-probes/test/run-work-apis.test.ts`, `.github/actions/prepare-work-apis/action.yml`.
  - Edit: `.github/workflows/digest.yml` (job `work`: the step `Verify faithfulness model and install its native API` and the scorer-wrapper call in `Work the shard`; job `run-model-guardrails-canaries`: the step `Work the picked pages`), `frontend/scripts/test-scope.ts`, `frontend/scripts/tests/test-scope.test.mjs`, `docs/reference/github-actions.md`, `docs/how-to/run-the-gates.md`.
- **Acceptance gates:** Local: `bun run --cwd services/host-probes check`; the named bun test only to debug; the selector test in `frontend/scripts/tests/test-scope.test.mjs` proves that the faithfulness and text-encoder CI inputs cover the new action path (the selector's patterns name `.github/actions/machine-apis/` today; `npm run test:changed -- --list` prints only the local groups, and the CI answers come from `node frontend/scripts/test-scope.ts --ci` with `BASE` and `HEAD` set). CI: the full suites. No test reads a workflow file (`CLAUDE.md` section 12); the workflow oracle is the observation below.
- **Oracle:** A bun test with two real fixture wrappers, small scripts that export a binding variable and run the rest of their command: `--prepared a,b` runs the command inside both with both variables present, an empty value runs it bare, an unknown family name is refused before the command starts, and `--strict` leaves the allow flag off each wrapper's argv. Observation: the next scheduled Content refresh run's work jobs score items as before; read the shard logs for scored items and the day's eval rows. It cannot settle the workflow YAML itself.

Table T - Decisions, row #8

| Id | Decision | Authority |
| --- | --- | --- |
| T1 | One typed list in `run-work-apis.ts` holds each job-local API wrapper as its committed entry path keyed by family (the scorer now, the search encoder at Row #15), with the flag that lets that family degrade (`--allow-unscored`, `--allow-unencoded`); the composer owns the launcher, `bun run --no-install <entry>`. `--prepared <csv>` names the families to wrap, in list order; `--strict` leaves the allow flag off every wrapper, so a family that cannot start fails the command and never runs it with less. The digest and canary jobs run without `--strict` and the pipeline tests with it. Bun drops a `--` that directly follows the script path, so a strict call, which has no flag before the separator, carries a second `--` or the wrapper would never receive its own. The composer spawns each wrapper by its committed path and imports no family package, so there is no package cycle (the text-encoder package depends on host-probes). An unknown name is refused before the command starts and an empty value runs the command bare. | Fowler |
| T2 | One composite action holds the preparation (today the HHEM block of `digest.yml`: the package install, asset preparation and the model test, all run through Bun) behind an input `faithfulness` and an input `strict`, and an output `prepared` that lists only the families that prepared. Without `strict` a family that failed to prepare is left out, so today's degrade is kept; with it the step fails. A new family costs one list entry and one prepare block and no workflow edit. | Fowler |
| T3 | Three callers: the digest `Work the shard`, the planted-canary `Work the picked pages` and the pipeline tests' `Run the test case` (Row #13). The machine listener stays the caller's choice: the digest gets its recording variant through `measure`, the others through `run-listener-task.ts`. That is the one intended difference between the jobs. The canary job names no family until Row #15, because it runs without the scorer by design; moving it onto the composer now means the search encoder needs no workflow edit there later. | Fowler |
| T4 | The jobs stay jobs of their own workflows. Production runs one shard per runner and commits it; the test runs several shards per runner and commits only trial ledgers. No shared job-level mechanism holds both without inputs for shards per runner, config root and whether to commit. | Fowler |

Table U - Rejected alternatives, row #8

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| U1 | A composite action alone | It cannot hold the command or later steps; it saves about 25 lines of YAML and removes none of the drift, which lives in the wrapper chain. | Edit each of the three callers for every new family; count the edits over the next family. | Fowler |
| U2 | A reusable workflow for `work` | It moves the production job into a new file and needs inputs for shards per runner, config root and commit-or-not, which is a trial mode in a second file; timeout and runner live in the called file and `env` is not inherited. | One production workflow split and a dispatch of both callers to compare; measure by diffing the two jobs' step lists. | Fowler |
| U3 | Make the pipeline test a trial mode of `digest.yml` | It puts the test under the workflow-wide `contents: write` grant that only its commit job holds today, and doubles the daily workflow's dispatch surface. | A permissions split of `digest.yml` per job and a review of every input's effect on a committed day. | Fowler |

## 10. Row #9 - Extract the selected-articles assembler from the planner

### Row #9 - Extract the selected-articles assembler from the planner

- **Level:** 2 - a structural extraction in a production path; the artifact's bytes do not move.
- **Scope:** Extract the function that assembles the digest's selected-articles artifact out of `executePersistence`, so the planner and the page-planning script share one assembler.
- **Files touched:**
  - New: `services/feed-ingest-plan/src/build-digest-selected-artifact.ts`, `services/feed-ingest-plan/test/build-digest-selected-artifact.test.ts`.
  - Edit: `services/feed-ingest-plan/src/api/persistence-operation.ts`.
  - The planner tests that reach persistence (search `executePersistence` and `persist_article_text` in `services/feed-ingest-plan/test`; `parsed-articles-workflow.test.ts` is the one that runs the digest artifact's branch) run unchanged.
- **Acceptance gates:** Local: `bun run --cwd services/feed-ingest-plan check`; the named test only to debug. CI: the full planner suite.
- **Oracle:** The existing persistence tests pass unchanged, and the new test runs a fixed two-feed plan that asks for article text, feeds the selection the persist stage wrote to the extracted function and compares its JSON string with the artifact file (the digest branch cannot be handed a batch directly: its extraction evidence exists only inside such a plan run). The row is a refactor, so the check passes at both ends by design; what it can catch is a changed byte at the call site - rank offset, producer, configuration hash, tier or serialisation. An edit inside the assembler moves both sides of that comparison, so the extraction itself is checked once by writing the same fixed plan's artifact on the base commit and on the branch and comparing the two files with the random occurrence ids masked. It settles nothing about the script.

Table V - Decisions, row #9

| Id | Decision | Authority |
| --- | --- | --- |
| V1 | The structural commit comes first and alone: `buildDigestSelectedArtifact` is a pure function from the selected content, the extraction evidence, the tiers, the header, the configuration hash, the producer commit and the rank offset to the artifact parsed by `DigestSelectedArticlesArtifactSchema`; `executePersistence` calls it. | Fowler |
| V2 | No persisted shape moves: the artifact schema and its version, the persist route and the selected-articles ledger rows are untouched. | Fowler |

Table W - Rejected alternatives, row #9

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| W1 | Assemble the artifact a second time in the script | A second writer of a TypeScript-owned contract that drifts silently. | One more assembler under no shared test; price by counting the artifact fields the planner adds per release. | Fowler |

## 11. Row #10 - Plan given pages with the planner's own code

### Row #10 - Plan given pages with the planner's own code

- **Level:** 3 - a new planner entry that writes the digest's input artifact.
- **Scope:** A script in the planner package reads named pages with the planner's own fetch, parse and prepare code and writes the selected-articles artifact for them without ranking, so a test can run the digest on given pages.
- **Files touched:**
  - New: `services/feed-ingest-plan/scripts/plan-given-pages.ts` (routing only), `services/feed-ingest-plan/src/read-given-page.ts`, `services/feed-ingest-plan/src/build-unranked-selection.ts`, `services/feed-ingest-plan/src/declare-given-pages-request.ts`, `services/feed-ingest-plan/test/plan-given-pages.test.ts`.
  - Edit: `services/feed-ingest-plan/package.json` (a script entry), `docs/architecture/sources/feed-plan-runner.md`.
- **Acceptance gates:** Local: `bun run --cwd services/feed-ingest-plan check`; the named test only to debug. CI: the planner's frozen install and full suite.
- **Oracle:** With a recorded transport at the `createSourceFetcher` boundary, three pages over two shards produce an artifact `DigestSelectedArticlesArtifactSchema` accepts, with round-robin worker assignment, zero ratings, item ids from `deriveDigestItemId` and word counts from the planner's counter; a withdrawn page fails the run naming the address and the failure class and never the host's text; an inactive feed is refused. It cannot settle live-site behaviour.

Table X - Decisions, row #10

| Id | Decision | Authority |
| --- | --- | --- |
| X1 | An in-process script in the planner package, not a route. The HTTP chain needs planner history under `state/`, `select-articles` ranks and drops old pages, and `persist-selected-articles` writes selected-article ledger rows; a test must do none of that. A new route would widen the production API (dated prefix, `PLANNER_API_PATHS`, clients) for one test workflow. `packages/feed-probe` is the precedent: the same primitives composed with no planner state. | Fowler |
| X2 | The script is routing only. `read-given-page.ts` composes `createSourceFetcher`, `parseDocument("article")` and `prepareArticleInput`; `build-unranked-selection.ts` is a pure function from pages to the artifact (zero ratings, round-robin shards) through Row #9's assembler. | Fowler |
| X3 | Input is one JSON file `{execution, commit, shard_count, pages:[{feed_id, url, title}]}` validated by a TypeScript-owned schema and written by the Python draw; stdout carries only `date=` and `item_ids=`. The draw (`pick`) stays Python: six utilities read `PipelineTestsConfig` and the plan job still runs Python for the matrix and the model reference. | Fowler |
| X4 | No persisted shape moves. `DigestSelectedArticlesArtifactSchema` owns the file; `backend/idhazh/contracts/selected_articles_file.py` is Python's read copy, held by `backend/tests/contracts/test_selected_articles_file.py`; the hand-built Python writer in `pipeline_draw.py` is the only non-test second writer and goes in Row #12. | Fowler |
| X5 | Weight and publisher now come from the catalog the planner reads rather than Python constants (the tier already came from it), and item ids may change if canonicalisation differs from the Python codec; the pull request says so. | Fowler |

Table Y - Rejected alternatives, row #10

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| Y1 | A new planner route | It widens the production API for one test workflow. | A dated route family, clients and docs; the second consumer would be the measurement that justifies it. | Fowler |
| Y2 | Drive `/fetch-document` then `/select-articles` | It needs planner state and selection would drop old pages. | Seed planner history and relax freshness for a draw; price by running one draw through selection. | Fowler |
| Y3 | A synthetic feed through the whole planner entry, as the canary job does | The planner refuses local and private addresses and selection still ranks and drops. | Host drawn pages at public addresses; not measurable without a host. | Fowler |
| Y4 | TypeScript reading `config/pipeline-tests.json` | It teaches the planner a test workflow's config and adds a second copy of its shape. | A TypeScript copy of `PipelineTestsConfig` under a named test. | Fowler |

## 12. Row #11 - Retire the Python hand tools that fetch pages

### Row #11 - Retire the Python hand tools that fetch pages

- **Level:** 3 - tools, their tests and the docs that name them are removed; no persisted shape moves.
- **Scope:** Delete `probe_feeds.py` and the reference-dataset tool's two network verbs, with their tests and the docs that name them.
- **Files touched:**
  - Delete: `backend/utilities/probe_feeds.py`, `backend/tests/test_probe_feeds.py`.
  - Edit: `backend/utilities/build_reference_dataset.py` (the verbs `fetch` and `extract-urls`, the functions `fetch_articles`, `_robots_for` and `extract_supplied`, and the helpers only they use: `_usable_text`, `open_run`, `checkpoint_path`, `outcome_of` and `extraction_of`), `backend/tests/test_reference_dataset.py` (the `extract-urls` section; no test calls `fetch_articles`, and the export, verify and select tests write their saved run from typed rows instead of calling the retired verb), `backend/idhazh/telemetry/publish/source_health.py` (the alarm text names the retired probe and will name the TypeScript probe with the same flags), `backend/tests/test_publish_source_health.py` (the assertion that the alarm names a next step), `packages/feed-probe/test/feed-probe-cli.test.ts` (one test for the derived-source-ID duplicate rule, whose only test was in the deleted Python file).
  - Docs: `docs/how-to/measure-a-classifier.md` (the verb table and "Building it"), `docs/reference/source-text-api.md` (Table D row D4's example), `docs/architecture/sources/i-feed.md` (the table row that names `probe_feeds.py`), `docs/concepts/growing-reads.md` (the sentence that counts `plan` among four verbs), `docs/architecture/sources/discovery.md` (the two sentences that name the Python probe).
- **Acceptance gates:** Local: `ruff check .` and `mypy`; `bun run --cwd packages/feed-probe check` and `test`; search `probe_feeds`, `fetch_articles`, `extract_supplied`, `_robots_for`, `build_reference_dataset.py fetch` and `extract-urls` across `backend/`, `docs/`, `frontend/` and `.github/` and confirm no live match remains. CI: the full suite.
- **Oracle:** `backend/tests/test_reference_dataset.py` still passes for the offline verbs, `backend/tests/test_publish_source_health.py` passes with the alarm naming the TypeScript probe, and a search finds no caller of `fetch.fetch` or `robots_rules` left in the two tools. It cannot settle that nobody runs the tools from a checkout outside the repository.

Table Z - Decisions, row #11

| Id | Decision | Authority |
| --- | --- | --- |
| Z1 | `probe_feeds.py` retires: `packages/feed-probe` does the job on the planner's own fetcher, takes the same `--from-config`, `--id` and `--articles` flags, and the last source additions used it. The source-health alarm that tells an operator how to probe a feed names it. | Fowler |
| Z2 | `build_reference_dataset.py` retires both network verbs, `fetch` and `extract-urls`; `extract_supplied` also reads pages and robots, so naming only `fetch` would miss it. The offline verbs, `ReferenceExtractionRow` and its robots field stay. The cost is no live rebuild of either dataset from Python: dataset 1 is frozen, and dataset 2's extraction is frozen with a plan that rejected refetching. A new dataset needs a named request built on a TypeScript reader. | Fowler |
| Z3 | `reference_dataset.request_delay_seconds` and `article_words_min` (the committed block in `config/idhazh.json`) and `ReferenceDatasetLocalConfig.request_delay_seconds` (a frozen collection's `config.json`) stay and are read by nobody after this row, for the persisted-shape reason in Table B (B6). `ExtractConfig` holds `user_agent` and `request_timeout_seconds` and has no `request_delay_seconds`. | Fowler |

Table AA - Rejected alternatives, row #11

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AA1 | Port the network verbs to the TypeScript fetcher | No consumer: both datasets are frozen. | A TypeScript reader of the collection format and a parity check against the Python extraction of a frozen set. | Fowler |
| AA2 | Keep the tools and with them the fetcher | Keeping two hand tools keeps the whole fetcher and `protego`, which are the code this plan retires. | The fetcher, its robots reading and their tests stay; price by counting their lines. | Fowler |

## 13. Row #12 - Plan the pipeline tests' pages with the script

### Row #12 - Plan the pipeline tests' pages with the script

- **Level:** 3 - a workflow step and a Python entry change what the pipeline tests read.
- **Scope:** The pipeline tests' plan step runs Row #10's script on the drawn pages, and the Python fetch, extraction and hand-built artifact writer leave `pipeline_draw.py`.
- **Files touched:**
  - Edit: `.github/workflows/idhazh-pipeline-tests.yaml` (job `plan`: delete `Install digest item identity codec`; keep `Install the machine listener` as the install-only runtime step and reword its comment; replace `Plan the articles` with a frozen install of the planner and the script call; `Upload the selected articles` errors when its file is missing), `backend/utilities/pipeline_draw.py` (`pick` also takes the execution and commit and writes the request file; `plan`, `_read_page`, `_drawn_items`, `_selected_article` and `build_selected_articles_file` retire), `backend/tests/test_pipeline_draw.py`, `backend/utilities/pipeline_test_case.py` (the comment above `SELECTED_ARTICLES_FILE`, which says the draw imports it).
  - Docs: `docs/reference/github-actions.md` (section Pipeline tests: the sentence that says the plan job reads each page with the pipeline's own fetcher and extractor), `docs/reference/source-text-api.md` (the example under "Run a command that cleans" and Table D row D2), `docs/architecture/sources/discovery.md` (the paragraph under "Live acquisition" that says the Python draw fetches the pages and needs the common-contracts install).
- **Acceptance gates:** Local: `ruff check .` and `mypy`; `backend/tests/test_pipeline_draw.py` with `pytest -n 0` only to debug. CI: the full suite, whose `gates` job already installs the planner for the native handoff test. Observation after the merge: one pipeline-test dispatch whose `report` job lists every drawn item; it commits trial ledgers only and is not a merge gate. A draw that lands on a page the planner refuses as paywalled (one of 21 candidates when read) ends at `Plan the articles` naming it; dispatch again, because a new run id draws again.
- **Oracle:** The request file Python's `pick` writes is accepted by the TypeScript request schema, checked with the Bun-parse idiom `test_pipeline_draw.py` already uses for the planner's schema; Row #10's bun test holds the artifact side. It cannot settle that every drawn page is still live.

Table AB - Decisions, row #12

| Id | Decision | Authority |
| --- | --- | --- |
| AB1 | Python stays in the plan job: `pick`, the matrix (`pipeline_test_case.py jobs`) and the model reference still need it. `machine-apis` stays as an install-only step because the planner links host-probes. The item-id codec step, `plan` and its helpers are deleted, since the planner derives the ids. | Fowler |
| AB2 | One post-merge dispatch is the oracle for this row and Row #13 together: it commits trial ledgers only (the commit job's existing scope) and is an observation, not a gate. | Fowler |
| AB3 | `config/pipeline-tests.json` and its draw are unchanged; a drawn page that cannot be read still fails the draw before any runner starts a model. | Fowler |

Table AC - Rejected alternatives, row #12

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AC1 | Move `pick` to TypeScript | It removes no step: six Python utilities read the config and the plan job still runs Python for the matrix and the model reference. | A TypeScript copy of `PipelineTestsConfig` under a named test (Y4). | Fowler |

## 14. Row #13 - Run the pipeline tests on the shared work-shard runtime

### Row #13 - Run the pipeline tests on the shared work-shard runtime

- **Level:** 3 - a workflow job's setup and command wrapper change; one dispatch input is added.
- **Scope:** The pipeline tests' runner job calls Row #8's composite action and composer, in strict mode, around its work command, with the faithfulness scorer a dispatch input that defaults to off.
- **Files touched:**
  - Edit: `.github/workflows/idhazh-pipeline-tests.yaml` (job `test-case`: the preparation and the `Run the test case` step; a boolean dispatch input `faithfulness`; the header comment that says the scorer is skipped), `backend/utilities/pipeline_test_case.py` (a `--faithfulness` flag; the work command's argument list becomes a pure function), `docs/reference/github-actions.md`, `docs/reference/ci-dispatch-inputs.md` (the input inventory and its counts).
  - New: `backend/tests/test_pipeline_test_case.py`.
- **Acceptance gates:** Local: `ruff check .` and `mypy`; the new test with `pytest -n 0` only to debug. CI: the full suite. Observation after the merge: the dispatch named in Row #12 shows each runner starting under the composer.
- **Oracle:** The pure function that builds the `idhazh work` argument list includes `--no-faithfulness` unless `--faithfulness` is passed and carries the same shard, date, config root and commit either way. It cannot settle the workflow YAML; the dispatch observation reads it.

Table AD - Decisions, row #13

| Id | Decision | Authority |
| --- | --- | --- |
| AD1 | The faithfulness scorer stays off in the pipeline tests and becomes a shared input named as the digest names it: a boolean dispatch input `faithfulness`, default false, feeds the composite action's input and the work command's flag. The weights are a second download per runner; that cost is unmeasured, and the first dispatch with the input on shows the step time. | Fowler |
| AD2 | A scorer shared by several shards on one runner's 16 GB beside the model server is unmeasured; measure it before a test case enables `faithfulness` together with `n_parallel` above 1. | Fowler, Carmack |
| AD3 | The pipeline tests keep running several shards per runner through `pipeline_test_case.py run`, whose children inherit the environment and so the composer's bindings. | Fowler |
| AD4 | The pipeline tests call the composer with `--strict` and the composite action with `strict: true`: a family that cannot prepare or start fails the test case, so a trial never silently lacks a process production has. A failure after start follows production's rule instead: Row #1's step drops, records once and the shard goes on, and the trial's null columns and the run's warning annotation make it visible. | Fowler |

Table AE - Rejected alternatives, row #13

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AE1 | Switch the scorer on in the pipeline tests now | It adds a download and memory the tests did not carry and nobody asked to test. | Read the extra step time on the first dispatch with the input on. | Fowler |
| AE2 | One shard per runner, as production runs | It changes the test's cost and `config/pipeline-tests.json` semantics for no behaviour a test checks. | Re-derive the runner count per case from `shard_count` and compare runner minutes on one dispatch. | Fowler |
| AE3 | Make a dropped optional step fail a pipeline test | A second behaviour for Row #1's step, which production must not have; a test would then run a different path from the one it tests. | A test-only mode in the edge, or the report job reading the run's warning annotations; count how often a step drops across a few trial runs before taking it. | Fowler |

## 15. Row #14 - Retire the Python fetcher and drop protego

### Row #14 - Retire the Python fetcher and drop protego

- **Level:** 3 - a library trims to its vocabulary, a dependency leaves, and several tests and docs change; no persisted shape moves.
- **Scope:** Delete the Python page fetcher and its robots reading, remove `protego`, and trim `fetch.py` to the vocabulary other code still imports.
- **Files touched:**
  - Edit: `backend/idhazh/fetch.py` (trim in place: delete `fetch`, `FETCHER_VERSION`, the transport and timing machinery including `FetchResult.with_robots_ms`, the address checks, `RobotsRules`, `robots_url`, `robots_rules`, `refused` and the backoff; keep the vocabulary other code imports, such as `FetchResult`, `FetchTimings`, `ROBOTS_REFUSALS`, `BLOCKED_REASONS`, `classify_status`), `backend/idhazh/stages/common.py` (`live_fetcher`, `_permitted_reader`, the `Fetcher` alias if a search finds no user, and the imports only they used), `backend/idhazh/contracts/knobs/extract.py` (`user_agent` and `request_timeout_seconds` carried no description, so each gains one that says no run reads it), `backend/tests/test_extract.py` (delete the fetch, robots, transport, retry and timing sections; rewrite the tests that read through a loopback fetch to build a `FetchResult` directly), `backend/tests/test_spans.py` (the robots-span test and the `live_fetcher` use), `backend/tests/test_telemetry.py` (three uses of `refused` become one builder over `ROBOTS_REFUSALS`), `backend/idhazh/gardener/github_collections.py` and `backend/tests/gardener/test_github_collections.py` (docstrings that describe the fetcher's connection-class injection), `pyproject.toml` (the `protego` pin and its comment block), `frontend/scripts/run-checks.ts` (`pythonModulesFor`), and the comments and descriptions that name code this row deletes: `backend/idhazh/cli.py`, `backend/idhazh/contracts/feed_health.py`, `backend/idhazh/contracts/knobs/model_server.py`, `backend/idhazh/contracts/reference_dataset.py`, `backend/idhazh/telemetry/spans.py`.
  - Delete: `backend/idhazh/derive_item_ids.py`, `backend/tests/support/fetch_transport.py`, `tests/fixtures/robots/`, and `packages/common-contracts/scripts/derive-digest-item-ids.ts`, the Bun side that only `derive_item_ids.py` called.
  - Docs: `docs/architecture/sources/trust-boundary.md` (rewrite the robots table, the `protego` section and "permission is a value"; add a design rationale that no producer reads robots files), `docs/reference/source-yield.md` (delete the section on the cost of the robots parser), `docs/architecture/sources/health.md` (the robots columns and the permission lens: say no producer writes them and they stay for older rows), `docs/architecture/sources/discovery.md` (the sentence that says Python's robots policy is unchanged), `docs/architecture/contracts/determinism.md` (the paragraph on fetch policy and `FETCHER_VERSION`).
- **Acceptance gates:** Local: `ruff check .` and `mypy`; search `from idhazh.fetch import` and confirm it lists only vocabulary users; `pip install -e .` resolves without `protego`. CI: the full suite.
- **Oracle:** The search lists only vocabulary users, `pip install -e .` resolves without `protego`, and the frontend binding tests over the item-health and feed-health vocabularies (`RobotsOutcome`, `FetchOutcome.ROBOTS_DENIED`, `FailureCode.ROBOTS_*`, the `robots_ms` column) stay green and unchanged: that is the proof historical rows remain readable. It cannot settle that no script outside the repository imports the module.

Table AF - Decisions, row #14

| Id | Decision | Authority |
| --- | --- | --- |
| AF1 | Retiring the fetcher and its callers makes the narrower step - removing only the robots reading from the Python fetcher and then `protego` - throwaway, so that step has no row of its own. The robots code lives only in `fetch.py`, `live_fetcher` and the two hand tools Row #11 retires, so a row that removed robots reading first would edit lines this row deletes. The narrower step's non-throwaway remainder lands with the last importer: the `protego` pin and its comment block, the module preflight entry, the robots fixtures and tests, `derive_item_ids.py` (its last users are `pipeline_draw.py`, `probe_feeds.py` and `test_pipeline_draw.py`, which Rows #11 and #12 change) and the docs. `feedparser` stays, because `discover.py` uses it. | Fowler |
| AF2 | `fetch.py` is trimmed in place and not deleted: `extract.py` imports `FetchResult`, `telemetry/census.py` imports `ROBOTS_REFUSALS` and `BLOCKED_REASONS`, and many tests build `FetchResult`. Deleting or renaming it waits for B5's steps and a move of the remaining vocabulary (`FetchResult`, `FetchTimings`, `ROBOTS_REFUSALS`, `BLOCKED_REASONS`, `classify_status`) to a named home. | Fowler |
| AF3 | No persisted contract shape changes. Only descriptions of the fetcher-only knobs in `contracts/knobs/extract.py` are reworded, and the robots span name and attributes in `telemetry` stay: rows and traces written before the TypeScript planner stopped reading robots files must stay readable, so the robots enums, failure codes, the `robots_ms` column and their census decoding stay. `url_transport.py` stays because `discover.py` uses it. | Fowler |
| AF4 | `ExtractConfig.user_agent` and `request_timeout_seconds` become unread and stay, for B6; only their descriptions are reworded. | Fowler |
| AF5 | The Python fetcher's post-DNS public-address check leaves with it. It guards no production path (the planner's own checks do), and after Rows #11 and #12 no Python caller fetches the open web, so no control on a live path weakens; the trust-boundary page stops claiming it and points at the planner's target checks. | Fowler |

Table AG - Rejected alternatives, row #14

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AG1 | A separate row for the narrower step first, dropping robots reading and `protego` before the fetcher goes | Every code line it edits is deleted by this row; only the dependency and docs outlive it. | One extra pull request of throwaway edits; the gain is `protego` leaving sooner, which no job waits for. | Fowler |
| AG2 | Delete `fetch.py` outright | It breaks `extract.py`, the census decoding and a dozen test builders. | B5's steps plus moving the remaining vocabulary to a named home and repointing every importer first. | Fowler |

## 16. Row #15 - Encode article tags and coherence through the search encoder

### Row #15 - Encode article tags and coherence through the search encoder

- **Level:** 3 - a production work-shard path changes runtime; no persisted shape moves.
- **Precondition:** Row #7's reading holds its deciding statistics for tags and coherence (P1, P4 and P7; Table Q, Q5). Otherwise stop and send the reading to the user.
- **Scope:** The work stage's article tags and the `coherence` eval column take their vectors from the search encoder through Row #6's client, and the composer starts that process for every job that runs a work shard.
- **Files touched:**
  - Edit: `backend/idhazh/classification.py` (`ClassificationContext` holds an encoder in place of the session and tokenizer; `load_context` keeps every check of our config and digests and stops building a session), `backend/idhazh/stages/work.py` (the coherence encoder is the client in place of `encoder_if_committed`), `services/host-probes/src/api/run-work-apis.ts` and `services/host-probes/test/run-work-apis.test.ts` (one list entry), `.github/actions/prepare-work-apis/action.yml` (one prepare block), `backend/tests/pipeline/test_desk_field.py`, `backend/tests/test_embedding_metrics.py`.
  - Docs: `docs/concepts/classification.md` (the paragraphs that say where the worker loads the encoder), `docs/concepts/evaluation.md` (the coherence paragraph), `docs/architecture/text-encoder.md`, `docs/reference/github-actions.md`.
- **Acceptance gates:** Local: `ruff check .` and `mypy`; `bun run --cwd services/host-probes check`; confirm with `npm run test:changed -- --list` from `frontend` that the backend group and the host-probes job are selected; the two Python test modules and the composer test run only to debug. CI: the full suites. Observation after the merge: on the next scheduled Content refresh run each work shard's log shows one `search-encoder.lifecycle` start event and the day's eval rows hold a non-null `coherence`.
- **Oracle:** Against the real test listener from Row #4, with no mock: the two real-model tests in `test_desk_field.py` keep their assertions (a section's own definition assigns that section; the trade lens's definition assigns its tag); with no binding, `stage_work` finishes, items carry phrase tags, `coherence` is null and exactly one warning for each of the two steps names it; a skipped or refused text from the service drops the step and never the shard. It cannot settle tag agreement over real articles (Row #7's P4) or timing on a hosted runner.

Table AH - Decisions, row #15

| Id | Decision | Authority |
| --- | --- | --- |
| AH1 | The work stage builds both clients without checking for a binding: tags with the cap `classification_encoding.max_tokens`, coherence with `assist.max_tokens` (N3). An absent binding is the client's first-use failure inside Row #1's step, which records once and leaves the column null - the answer `encoder_if_committed` gave for a partial checkout, now through one path. A local run without the wrapper therefore gets phrase tags and no coherence and says why; the wrapper line sits in the text-encoder page (Row #5). | Fowler |
| AH2 | The checks of our own config stay in Python and still fail the shard: comparison-group sources, the per-file digests of the committed model files, and the model's `config.json` capacity and width. They are a contract on committed files, and the service verifies only the model weights. What goes is the session, the tokenizer and the graph-metadata width probe; the width check is the one the client makes on every vector against `classification_encoding.dimensions`. | Fowler |
| AH3 | `coherence` is a column of the eval-ledger row the work shard composes (`state/raw/summary-quality-evals/`). Clustering does not read it, and the standalone summary evaluator's coherence dimension is a different measurement that does not move. Rows already written keep their values, nothing recomputes them, and `backfill-vectors` rewrites vector blocks only. The console's trend can show a step at the cutover as large as P7's difference. | Fowler |
| AH4 | The composer gets one list entry and the composite action one prepare block, as Row #8 intended: a frozen install of the text-encoder package with the same `ONNXRUNTIME_NODE_INSTALL: skip` the story-services install uses, a run of Row #4's `test:search-model` script against the committed model, and the family named in `prepared` only when both pass. The digest, the planted-canary job and the pipeline tests then start the search encoder with no further workflow edit. | Fowler |
| AH5 | One search process per runner, so one per digest shard; on a runner that works several shards (the pipeline tests) they share it through the bounded queue (J4). The process's resident memory is read from Row #4's lifecycle event on the first run and written into the text-encoder page; no threshold is claimed before that reading (Guardrail #2). | Fowler, Carmack |
| AH6 | The encoder's CPU moves out of the shard's measured window, as the scorer's already is, because the wrapper sits outside the measured command; the client call's wall time stays inside the per-item timing. | Fowler |

Table AI - Rejected alternatives, row #15

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AI1 | Move vectors to the service and keep tags and coherence on the in-process encoder | Two arithmetics in one shard, and the in-process encoder with `onnxruntime` and `tokenizers` stays installed for two callers. | The install seconds and bytes of the two libraries on every job; measure on one runner. | Fowler |
| AI2 | Fall back to the in-process encoder when the service cannot start | A second implementation of the same arithmetic kept alive for a failure Row #1 already degrades. | Keeping `embed.py`'s runtime and both pins; Row #17 would not run. | Fowler |
| AI3 | Recompute `coherence` for closed days with the new encoder | It rewrites committed eval rows (Level 5) and no reader needs old and new on one scale. | One re-encode of every saved summary and a ledger rewrite; price it from P7's difference first. | Fowler |

## 17. Row #16 - Write published search vectors through the search encoder

### Row #16 - Write published search vectors through the search encoder

- **Level:** 5 - it changes the writer of published vectors.
- **Precondition:** The user names an option from Table R in the executing session. Without one the executing agent stops (Table A, trigger 1). Table AK says what this row does under each option.
- **Scope:** Every Python caller that writes or measures published search vectors takes them from the search encoder through Row #6's client: the digest assemble stage, the vector backfill, the canary-day builder and the retrieval measurement.
- **Files touched:**
  - Edit: `backend/idhazh/stages/assemble.py` (`stage_assemble` builds the client), `backend/idhazh/assemble.py` (`build_embeddings` takes the `Encoder` protocol and the assist knobs), `backend/idhazh/stages/backfill_vectors.py` (`earns_a_vector`, `needs_backfill` and `stage_backfill_vectors` take the knobs and the client), `backend/idhazh/cli.py` (the backfill wiring), `backend/utilities/build_canary_day.py`, `backend/idhazh/evals/retrieval.py` (`embed_queries`), `backend/utilities/measure_retrieval.py`, `backend/tests/test_assemble_embeddings.py`, `backend/tests/test_backfill_vectors.py`.
  - Workflows and launchers: `.github/workflows/digest.yml` (job `assemble`: the step `Assemble and publish`), `.github/workflows/backfill.yml` (install steps, the wrapper around the repair command and the comment that calls the encoder and tokenizer base dependencies), `.github/workflows/ci.yml` (job `site`: the install step), `frontend/scripts/backend-listener.ts`, `frontend/scripts/run-checks.ts`, `frontend/tests/support/build-canary-day.ts`.
  - Docs: `docs/reference/github-actions.md` (the assemble description and the section Vector backfill), `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md` (who writes the vectors, and the day that spans the cutover), `docs/concepts/config/appearance.md` (the paragraph that says `embed.py` reads the two knobs), `docs/architecture/text-encoder.md`.
  - Under R4 only: `config/text-encoder/search-settings.json` (Table AK, AK4).
- **Acceptance gates:** Local: `ruff check .` and `mypy`; `npm run test:changed -- --list` from `frontend` selects the backend group and the site job; the two test modules run with `pytest -n 0` only to debug. CI: the full suites, including the browser suites that build the canary day. Observation after the merge: the first scheduled digest day written after it carries an `embeddings` block whose count equals the number of its readable items, `check-publication` passes in the job, the service's start event reports a `weights_sha256` equal to the committed digest, and one headline from that day is found by a search on `/archive/` in the integrated browser.
- **Oracle:** Against the real test listener: `build_embeddings` over a real fixture day returns, for each item, exactly the bytes `quantise` makes from the service's vector for that text, and the reader-side decoder in `test_search_index.py` reads them; the backfill rewrites a closed fixture day whose block is short, leaves a complete one untouched, and exits 1 naming the wrapper when no binding is present; the canary builder refuses with no binding; `embed_queries` returns one vector per query. It cannot settle search quality over real days (Row #7's P3) or the hosted run.

Table AJ - Decisions, row #16

| Id | Decision | Authority |
| --- | --- | --- |
| AJ1 | All four callers switch in one row, because the writer must change on one day and not drift caller by caller. The cutover day is the first digest assemble after the merge. | Fowler |
| AJ2 | `Embedder`'s two extra questions leave the class: whether a text earns a vector is the pure function in `choose_searchable_text.py` called with `assist.min_readable_letter_share` (every caller already holds `settings.app.assist`), and whether an encoder exists is the client's first-use failure. In assemble that is Row #1's drop and the day publishes without vectors; in the backfill an absent binding or a failed call fails the command, because it exists to write vectors and a silent no-op would report success for work that did not happen. | Fowler |
| AJ3 | The assemble command is wrapped from outside the story task and inside `measure`: `measure` then `run-search-encoder-task.ts --allow-unencoded --` then `run-digest-story-task.ts`. The Gemma process the story task owns is untouched, and the encoding cost stays inside the measured assemble task as it is today. The `assemble` job already installs the text-encoder package through the story-services action. | Fowler |
| AJ4 | The backfill workflow gains the frozen installs the wrapper needs and wraps the repair command without `--allow-unencoded`, so a broken encoder fails the dispatch. Where a run of the repair happens stays as the workflow's header gives it: on the machine that writes the other vectors. | Fowler |
| AJ5 | The canary-day builder and the retrieval measurement fail rather than degrade, as Row #1 requires of the builder: `underTheListener` nests the encoder wrapper without the allow flag when its caller asks, and `run-checks.ts` and `build-canary-day.ts` ask. The `site` job installs the text-encoder package unless a search shows it is already installed there. | Fowler |
| AJ6 | `merge_embeddings`, `build_search_index` and the month header need no change: vectors from the service share the model id, width and dtype, so a block it writes merges with one Python wrote earlier. The day that spans the cutover holds both arithmetics in one block, which is Table R's R2 cost; `backfill-vectors` skips a day whose block already matches the set it earned, so rewriting that day whole needs the force option AK3 describes. | Fowler |

Table AK - What this row does under each Table R option

| Id | Option | This row | Row #17 |
| --- | --- | --- | --- |
| AK1 | R1 - keep Python for search vectors | Not run: mark the row COLLAPSED and cite this table, which satisfies Row #17's dependency. | Runs as a smaller row: its Files are `backend/idhazh/embed.py` (delete `encoder_if_committed` and `EncoderOnFirstUse`) and the tests that name them, and its gates are `ruff check .`, `mypy` and a search that finds neither name. Both pins stay, `Embedder` stays live, and the dependency, ceiling, budget-tool and test-split steps below do not apply. |
| AK2 | R2 - accept for new days. **Recommended** | Runs as written above; nothing is re-encoded. | Runs in full. |
| AK3 | R3 - accept, then re-encode every published vector once | R2's steps, then a re-encode of every closed published day. `needs_backfill` skips a day whose block already matches the set it earned, and `is_closed` skips the current UTC day, so the batch plan includes a force option on the backfill command and waits for the cutover day to close. Level 5: the executing agent stops after R2's steps and returns the batch plan to the user before the first dispatch, sized from Row #7's measured per-item rate and the workflow's 45 minute job bound. | Runs in full after the re-encode. |
| AK4 | R4 - set the graph level to basic, then re-encode every published vector once | R3's steps preceded by one edit of `graph_optimization_level` in `config/text-encoder/search-settings.json` (the one file this option adds to the list above); the same stop. | Runs in full after the re-encode. |

AK2 is recommended for the reason Table R gives: it adds nothing to maintain and, when P1, P3 and P4 hold, readers' search stays within P3's tolerance.

Table AL - Rejected alternatives, row #16

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AL1 | Switch new days and leave Python as the backfill's writer | Two writers by design, both runtimes installed, and a rewritten day carries the older arithmetic. | `onnxruntime` and `tokenizers` stay; Row #17 shrinks to AK1's scope. | Fowler |
| AL2 | A config switch that chooses the writer | It keeps both runtimes alive behind a knob and makes every day's writer a deployment fact. | A knob, two code paths and a test of each; Row #17 would not run. | Fowler |
| AL3 | Record the writer on each day | A persisted-contract change (Table S, S4). | A schema version, a read-side rule and a frontend copy under both binding tests. | Fowler |

## 18. Row #17 - Delete the in-process encoder, onnxruntime and tokenizers

### Row #17 - Delete the in-process encoder, onnxruntime and tokenizers

- **Level:** 4 - it removes a runtime from the digest path, and putting it back would cost more than writing it.
- **Precondition:** Row #16 is DONE. Under option R1 it is COLLAPSED and this row is the smaller row Table AK (AK1) names, with none of the steps below that depend on the in-process encoder leaving.
- **Scope:** Delete `embed.py` and the dependencies only it needed, move the tests it carried to the modules they guard, and make Row #7's reading the standing check that replaces the pins.
- **Files touched:**
  - Delete: `backend/idhazh/embed.py`, `backend/utilities/token_budget.py`, `backend/tests/test_embed.py` (after its tests move).
  - New: `backend/tests/test_pack_vectors.py`, `backend/tests/test_choose_searchable_text.py`.
  - Edit: `pyproject.toml` (`onnxruntime==1.29.0` and its comment block, `tokenizers>=1,<2` and its comment, the `requires-python` upper bound and the comment that justifies it, the `onnxruntime.*` mypy override), `frontend/scripts/run-checks.ts` (`pythonModulesFor`), `backend/utilities/measure_encoder_parity.py` (the Python arm goes), `backend/tests/test_named_utility_inputs.py` (the `token_budget` case), `backend/idhazh/contracts/day_metrics.py` (a comment that names a constant that does not exist), `backend/idhazh/contracts/knobs/assist.py` (two descriptions that name the test that guards the browser copy and the model digests), `backend/tests/contracts/_fixtures.py` (a comment that names `embed.py`).
  - Docs: `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md` (the two pin bullets and the rejected row that refused host variation are replaced; the design rationale gains the new decision), `docs/reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md` (becomes the standing reading), `docs/concepts/config/appearance.md` (the two paragraphs that name `embed.py` and `test_embed.py`, and the sentence that says the budget tool reproduces the sweep), `docs/architecture/text-encoder.md`, `docs/concepts/search-quality.md` (a pointer to the standing reading), `docs/how-to/run-the-gates.md` (the slow-test sentence that names `test_embed.py`), `docs/reference/agent-notes/git-and-github.md` (the example frame `idhazh.embed:133`).
- **Acceptance gates:** Local: `ruff check .` and `mypy` with the override gone; in a fresh virtual environment `pip install -e .` resolves with no `onnxruntime`, `tokenizers` or `numpy`, and `python -m idhazh --help` and an import of `idhazh.stages.work`, `idhazh.stages.assemble`, `idhazh.stages.backfill_vectors` and `idhazh.cli` succeed there; a search of `backend/`, `frontend/`, `docs/`, `.github/` and `tools/` for `idhazh.embed`, `from idhazh import embed`, `Embedder`, `EncoderOnFirstUse`, `encoder_if_committed`, `build_encoder_session`, `build_tokenizer`, `encode_texts` and `token_budget` finds no live match. CI: the full suite on an install that has neither package. Observation after the merge: the next scheduled digest run installs without the two packages and publishes as before.
- **Oracle:** The pure-module tests pass at their new homes, the full suite is green on an install with neither package, and the standing reading's T-against-C arm runs on the first day after the merge and is no wider than the P-against-C floor the first reading recorded (Q6). It cannot settle a future engine release; re-running the reading when the service's lock changes is what watches that.

Table AM - Decisions, row #17

| Id | Decision | Authority |
| --- | --- | --- |
| AM1 | The deletion follows the importer search in the gates, so `embed.py` goes only when nothing names it. Pure code stays under the names Row #2 gave it: `pack_vectors.py`, `choose_searchable_text.py` and the client. | Fowler |
| AM2 | Dependencies leave with the code and none arrive: no pin, ceiling, hash lock or lock file replaces `onnxruntime` or `tokenizers`. `numpy` leaves the base install with `onnxruntime`, because nothing else in it requires it; every remaining importer (the story modules and the evaluation hand tools) runs where the dev extra (through `scikit-learn` and `scipy`) or the story runner's own requirements file installs it, and the base-install import check in the gates proves the digest path imports none. | Fowler |
| AM3 | The `requires-python` upper bound goes. Its stated reason was the wheel matrix of the exactly pinned `onnxruntime`; with the pin gone the bound states a wall that no longer exists, and an install on a newer interpreter that fails names the package that lacks a wheel. The change is reversible, so no measurement gates it (Guardrail #10). The floor stays at what CI installs. | Fowler |
| AM4 | `token_budget.py` retires. Its one headline figure is stale (about half of December's items sit at the cap) and Row #7's diagnostic P5 records the cap-hit share and the dropped-token distribution once, from the same tokenizing pass; the page names that reading and the script that reproduces it. | Andre, Fowler |
| AM5 | `test_embed.py` splits by what each class guards. The wire-format, browser-constant, readability and day-payload guards move to `test_pack_vectors.py` and `test_choose_searchable_text.py`, with the browser-constant guards still reading `encoder.ts`, `loader.ts` and the committed config. The arithmetic classes are deleted once each guarantee has a home: the arithmetic guarantees (batch independence, no padding, truncation, one thread, the punctuation-boundary strings) in Row #4's TypeScript tests; the ranking and wire guarantees (a query retrieves the item it is about, an unrelated query scores lower, ranking survives quantisation) in Row #6's client test over the real listener; and the reproduction of a committed vector in the standing reading's T-against-C arm (AM6). | Fowler |
| AM6 | Parity is measured and not pinned. Row #7's page becomes the standing reading: its T-against-C arm and its token-id comparison against the reader's tokenizer, re-run by the recipe written on the page when `services/text-encoder/bun.lock` changes, against the floor the first reading recorded. A figure wider than that floor goes to the user as a finding and fails nothing (Q6). The on-device page's design rationale records this in place of the pin bullets, and its rejected row that refused host variation is replaced by the reason this one is accepted: host variation already exists in production, and a measured reading costs less than a pin the project cannot keep current. | Andre, Carmack |
| AM7 | `measure_encoder_parity.py` loses its Python arm because no Python encoder remains; it keeps T against C, the token-id comparison and the retrieval recall over the labelled queries, on Q1's inputs with the two boundary strings read from the text-encoder test. | Andre |

Table AN - Rejected alternatives, row #17

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| AN1 | Keep `embed.py` as an offline fallback | A second implementation of the same arithmetic, which Rows #15 and #16 removed callers of; both libraries stay installed. | The two pins and the install bytes; price it with the install seconds on one runner. | Fowler |
| AN2 | Replace the pins with a Python lock file | Nothing is left in Python to lock, and the standing rule is no locks, hashes or pins. | A lock file kept current, and the review noise of every refresh. | Fowler |
| AN3 | Port the budget tool to TypeScript | No consumer until the cap question is asked again; it would need a second copy of the readability rule or a Python call. | A TypeScript report over named day files built on Row #7's tokenizing script, plus a copy of `readable_share` under a named test. | Andre |
| AN4 | Keep the `requires-python` upper bound | It states a limit that no remaining dependency sets. | A manual edit for each new CPython minor that a failing install would name anyway. | Fowler |
