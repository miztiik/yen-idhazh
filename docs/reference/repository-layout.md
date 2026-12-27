# Repository Layout

**Last Updated**: 2026-12-27

Every top-level directory, what it holds, who writes it, and whether a reader
ever sees it. Read this before adding a directory, or when deciding where a new
file belongs.

The rule this page enforces is [`CLAUDE.md`](../../CLAUDE.md) section 3. This
page is the reference form of it, with the reasoning.

## One question decides every directory

**Who writes it, and does it have to survive a fresh checkout?**

There is no database and nothing running at read time (Guardrail #1). So anything
a later run must read has to be a committed file, and anything a reader must see
has to be a published file. Every directory below is one answer to that
question, and the four answers do not mix.

| Answer | Directory |
| --- | --- |
| A person writes it, by hand | `.claude/`, `.github/`, `config/`, `docs/`, `notebooks/`, `tests/`, `tools/`, `TODO/` |
| A tool generates it, and it is committed | `state/`, `frontend/public/digest/`, `frontend/public/lab/` (the [small-model report page](../how-to/test-a-small-model.md#the-report-page)) |
| A tool generates it, and it is thrown away | `backend/var/`, `frontend/build/` |
| It is downloaded, not authored | `backend/models/`, `backend/bin/` |

## The committed map

| Path | Holds | Written by | Reaches a reader |
| --- | --- | --- | --- |
| `config/` | The tunable knobs: `idhazh.json`, `appearance.json`, `sources.json`, `taxonomy.json`, `watchlist.json`, text-analysis settings under `config/text-analysis/`, and one whole model per file under `config/models/` | a person | only the slice the site is handed |
| `config/prompts/` | Authored instruction text, one file per production, generator, caller, workflow or native UniEval task. Validated settings name exact files relative to the selected config root; readers never inventory the directory. [Prompt ownership](../architecture/summarize/prompt.md) | a person | no |
| `corpus/` | Saved source text. `corpus/harvested-articles/` holds the cleaned articles the [harvest API](harvest-corpus-api.md) collects. **`corpus/reference-dataset-1/` is a second collection in the same directory and a different thing entirely**: a frozen, hand-labelled set for measuring the article classifier, written once by hand and never by a run. **`corpus/reference-dataset-2/` is a third**: a collection built from a URL list supplied by hand, for a later balanced classification sample, with its own settings in `config.json` and its own `scratch/` subtree ignored by git | a run, in CI; `reference-dataset-1/` and `reference-dataset-2/` by a person | **never** |
| `backend/` | Build-time code. Not a service, ever. `backend/idhazh/` is the Python package (contracts, the native ledger-read adapter, evals and telemetry), `backend/idhazh/contracts/` the Pydantic models, `backend/idhazh/contracts/knobs/` one module per block of `config/idhazh.json`, `backend/utilities/` the operator tooling, `backend/tests/` its tests. `backend/digest-publication/` and `backend/visuals/` are Bun/TypeScript packages that assemble the digest and draw its charts | a person | no |
| `.github/workflows/` | CI, the daily pipeline, and the Pages deploy | a person | no |
| `.github/scripts/` | Only the retained `ai-pipeline.ts` generation experiment, including its logical event-source declaration; no caller packages, tests or coverage helpers | a person | no |
| `tools/` | Homes for independent caller programs, their private contracts and their tests; not API implementation source or generated output | a person | no |
| `tools/summary-generator-caller/` | Private full-analysis and summary-only callers, URL/fallback preparation, analysis contracts, package/lock/compiler files and `test/`; [caller contract](summary-generator-caller.md) | a person | no |
| `tools/article-illustrator/` | Manual TypeScript digest illustration comparison, with pinned runtime and prompt settings in `config/article-illustrator/`; [operator guide](../how-to/compare-digest-illustrations.md) | a person | not on the site |
| `tools/narrate-digest/` | Reads one median-length story per section aloud with each voice model through the speech service, checks news reading, and reports with the runner fingerprint and task performance; settings and cases in `config/narrate-digest/`; [operator guide](../how-to/narrate-the-digest.md) | a person | not on the site |
| `tools/small-model-tests/` | Summaries, stances and tags on each configured small model, one task per runner, with settings in `config/small-model-tests.json`; [operator guide](../how-to/test-a-small-model.md) | a person | not on the site |
| `tools/curious-chat-eval/` | Scores Curious chat's models on the committed case set (`curious-chat-cases.json`): answers each case with `packages/curious-chat`, grades with the faithfulness scorer and a judge model, and reports each share against its limit; [what it measures](benchmarks/what-the-chat-models-score-on-the-case-set.md) | a person | no |
| `tools/summary-eval/` | Manual and saved-summary Bun/TypeScript evaluation caller (`@idhazh/summary-eval`): strict `2026-12-17` Zod v4 contracts (`src/contracts/`), `llama-server` and Hono `machine` supervision, concurrent `faithfulness-scorer` (`127.0.0.1:8797`) and `summary_evaluator` UniEval (`127.0.0.1:3011`) HTTP clients with sibling failure isolation, saved-summary JSONL exporter, escaped Markdown reporting, and `test/`; [workflow contract](summary-evaluation-workflow.md) | a person | no |
| `tools/text-analysis-caller/` | Manual Bun/TypeScript text-analysis caller (`@idhazh/text-analysis-caller`): strict Zod v4 contracts (`src/contracts/`), independent process supervision for spaCy (`127.0.0.1:3020`) and GLiNER (`127.0.0.1:3021`), concurrent HTTP collection, bounded JSONL stderr capture, pure Markdown projections reading historical and current saved evidence, and `test/`; [operator guide](../how-to/run-spacy-tests.md) | a person | no |
| `tools/ai-pipeline-experiment/` | The retained generation experiment's saved-event reader and `test/workflow-handoff.test.ts`; its type-only dependency points to the retained writer; [saved-event contract](workflow-pipeline-events.md) | a person | no |
| `tools/select-runtime-release/` | The Bun program every model workflow runs to pick the published llama.cpp Ubuntu x64 CPU archive, with its tests. No runtime dependency, so a job can run it before it installs anything; [runner runtime](ci-model-runtime.md) | a person | no |
| `tools/check-config/` | The CI check that holds every file under `config/` to its TypeScript contract, with its tests; [what it checks](../architecture/contracts/schemas.md#what-checks-each-config-file) | a person | no |
| `services/summary-generator/` | Independent prepared-text summary API, native request/content helpers and bounded transport; no extraction, classification, machine sampling or report writing; [API contract](summary-generator-api.md) | a person | no |
| `services/serve-litert/` | Job-local API serving one LiteRT model from a `config/models/` preset, calling the LiteRT-LM library from TypeScript; bounds in `config/serve-litert.json`; [architecture](../architecture/serve-litert.md) | a person | no |
| `services/feed-ingest-plan/`, `services/host-probes/`, `services/task-performance/` | Native API implementations: feed owns planning/delivery, probes sample host resources and also serve source-text cleaning on the machine listener, and task performance records completed measurements | a person | no |
| `services/serve-pipeline-apis/` | Reusable local listener, health identity, private-pipe lifetime, cancellation, exact-child cleanup, safe diagnostics and typed evidence; no native API dependencies; [listener contract](serve-pipeline-apis.md) | a person | no |
| `services/local_api_host/` | Installed neutral Python package for guarded loopback FastAPI applications and explicit complete-application assembly: strict shared bounds, native lifecycle/health/schema retention, bounded body reads, one receiving operation and exact Uvicorn exit; no provider imports or service payload/event vocabulary; [host architecture](../architecture/local-api-host.md) | a person | no |
| `services/text-encoder/` | Native job-local API for verified text vectors, with pinned presets under `config/text-encoder/`; [encoder architecture](../architecture/text-encoder.md) | a person | no |
| `services/faithfulness-scorer/` | Job-local TypeScript ONNX faithfulness API serving both the digest scorer (`2026-12-16`) and standalone document evaluation (`2026-12-17`) on `127.0.0.1:8797`. Model checks use `config/summary-evals/faithfulness-scorer.json` and write only run-local evidence. [Scorer architecture](../architecture/evaluation/digest-faithfulness.md) | a person | no |
| `services/pages-publication/` | Job-local TypeScript API that decides whether the `pages.yml` run publishes, from CI and deployment evidence and named Git tree levels, and records how each run ended; bounds in `config/pages-publication.json`; [route contract](api-routing.md#current-pages-publication-family) | a person | no |
| `services/live-telemetry/` | Job-local TypeScript API that builds the intraday snapshot of uncompacted ledger days, pushes it to the orphan live branch and records each run; bounds in `config/live-telemetry.json`; [route contract](api-routing.md#current-live-telemetry-family) | a person | no |
| `services/cluster-stories/` | Native TypeScript event-clustering producer and consumer for Digest assembly, conflict rebuilds, Recovery, Canary projection and nightly Judge draws, with run-local vector caching and UUID state resolution; [cluster architecture](../architecture/cluster-stories.md) | a person | no |
| `services/synthesize-speech/` | Job-local API turning text into speech with the ONNX voice models in `config/synthesize-speech/models.json`, reporting speed and signal measurements; [architecture](../architecture/synthesize-speech.md) | a person | no |
| `services/label-items/` | Hand-run labelling tools, each a command and a loopback API: the faithfulness [label queue](../how-to/label-the-faithfulness-queue.md), and building, labelling and scanning the [classification reference sets](../how-to/measure-a-classifier.md); listener in `config/label-items.json` | a person | no |
| `services/track-topics/` | Job-local API that groups published stories into topics and events across days and writes consolidated digests; a Python worker fits the topics; [topic architecture](../architecture/track-topics.md) | a person | no |
| `services/persist-state/` | Job-local TypeScript API that loads and publishes manifest-checked state snapshots as assets of the `topic-state` prerelease; settings in `config/persist-state.json`, scratch under `backend/var/persist-state/`; [API reference](persist-state-api.md) | a person | no |
| `services/store-vectors/` | Job-local TypeScript API over a LanceDB store: hybrid search, rows, retirement and the snapshot table files of story, event and signature vectors; tables and limits in `config/store-vectors.json`; [API reference](store-vectors-api.md) | a person | no |
| `services/store-graph/` | Job-local TypeScript API over one SQLite file holding the topic tree, whose database refuses a broken tree; settings in `config/store-graph.json`, scratch under `backend/var/store-graph/`; [API reference](store-graph-api.md) | a person | no |
| `services/content-similarity-judge/` | Native TypeScript Council similarity judge, threshold-advice fitter, offline freeze/capture/score evaluator, saved-attempt threshold replay and holdout-sheet CLI; [judge architecture](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) | a person | no |
| `services/gardener/` | Native TypeScript Gardener (`@idhazh/gardener`): the shard planner, the task declarations and tasks, the shard runner and its landing, the history check and rewrite, the control-evidence append, the job-local HTTP service and the hand command `run-gardener-task.ts`. All four jobs of `.github/workflows/idhazh-gardener.yml` run it; [gardener architecture](../architecture/publishing/idhazh-gardener.md) | a person | no |
| `services/summary_evaluator/` | Installed Python UniEval evaluator (`python -m summary_evaluator --routes unieval` on `127.0.0.1:3011`) with `serve_http/`, `shared/` and `unieval/` children under `src/summary_evaluator/`; one locked distribution with an owned CPU worker and a locked path dependency on `services/local_api_host/`. Previous `api.json` readers (`2026-11-08` and `2026-11-07`) live with the serving contracts. Service cases stay in `tests/` and `tests/summary_evaluator_cases/`; settings live in `config/summary-evals/`; recorded UniEval fixtures retain their provenance | a person | no |
| `services/text_analysis/` | Container for independent provider projects. New files belong in provider subdirectories, never directly at this root; GLiNER additions go under `services/text_analysis/gliner/`. | a person | no |
| `services/text_analysis/spacy/` | Complete installed Python multilingual spaCy feature API, its manifest/lock, process-pool/model runtime, tests and model preparation script. The parent `services/text_analysis/` is a container with no loose spaCy project files. Production settings live in `config/text-analysis/`; the API writes only HTTP responses and stderr CloudEvents. [API architecture](../architecture/text-analysis/text-analysis-api.md) | a person | no |
| `services/text_analysis/gliner/` | Independent native schema-driven GLiNER2 analysis API (`python -m gliner_api`), its manifest/lock, dedicated loopback listener, local CPU model lifecycle, request-aware validation, functional/safety tests and preparation script. `gliner_api` imports no spaCy model, settings or feature code. Settings live in `config/text-analysis/gliner/`; output is only HTTP application data and validated stderr CloudEvents. [API architecture](../architecture/text-analysis/gliner-api.md) | a person | no |
| `packages/assign-heir-ids/` | Which new group of members keeps each earlier ID: most shared members, then earliest member, then ID order. The story-cluster service uses it for its cluster IDs | a person | no |
| `packages/feed-probe/` | The standalone TypeScript feed access and article readability probe, its CLI, machine-readable reports and package-local tests | a person | no |
| `packages/curious-chat/` | Asking the digest in the reader's browser: which stories an answer reads, which model writes it and how it loads, how the answer is written and checked, and the export, events and case set, with settings in `config/curious-chat/settings.json`. No `node:` imports, so a browser can load it; architecture of [story choice](../architecture/publishing/how-a-reader-asks-the-digest.md), [model loading](../architecture/publishing/how-a-readers-browser-loads-a-chat-model.md) and [answers](../architecture/publishing/how-a-digest-answer-is-written-and-checked.md) | a person | the unlinked model check page |
| `.github/agents/` | The seven persona advisors (`CLAUDE.md` section 13) | a person | no |
| `.claude/skills/` | Claude Code skill wrappers that point at `docs/`, so one procedure is not written twice | a person | no |
| `state/` | The append-only ledgers one run leaves for the next. Ledger-door data files under `state/raw/<prefix>/` and `state/compact/<prefix>/`; a family ledger's prefix includes its family folder. Similarity-judge ledgers live under `content-similarity-judge/` ([persistence](../architecture/contracts/persistence.md)). A ledger with multiple writers gives each writer its own day file. `state/raw/council-run-records/` holds council step records later packed under `state/compact/council-run-records/` | a run, in CI | the Data explorer may read compact data from the configured repository; ordinary panels use compact files staged for ledgers with registry consent ([panel delivery](../architecture/publishing/how-the-query-door-answers-a-panel.md#what-the-site-holds-for-the-door)) |
| `state/raw/<ledger>/set-aside/` | Each file a compaction could not read, moved under its old path below `state/` - a raw file, or a day or month file that could not be read when its period closed - and counted in its period's `set_aside`. No gardener step names the folder, so nothing reads a file there again or deletes it; a person reads it when the console shows a non-zero count ([../architecture/publishing/ledger-compaction.md](../architecture/publishing/ledger-compaction.md#a-file-that-cannot-be-read)) | the gardener's compaction, in CI | **never**: the site copies only `state/compact/` |
| `state/raw/traces/pipeline-tests/<id>/` | Pipeline tests write trial spans here as JSONL. These are not ledger-door parquet files. This tier-first sibling of production's `state/traces/` keeps trial retention separate from production retention ([../architecture/contracts/persistence.md](../architecture/contracts/persistence.md#design-rationale)) | a dispatch, in CI | **never** |
| `state/raw/pipeline-tests/<id>/<ledger>/`, `state/compact/pipeline-tests/<id>/<ledger>/` | A pipeline test case's Parquet ledgers use the same tier-first builders as production, with the case ahead of the ledger's folder. Shared host fingerprints omit the case. The named `compact-trial-*` declarations own these folders | a test dispatch writes raw; Gardener packs it | Explorer reads consented compact data as separate trial tables; no raw files are served to Explorer |
| `frontend/` | The published site, plus the digest payloads under `public/` | a person, and the pipeline under `public/` | yes |
| `tests/` | Cross-cutting fixtures: captured pages, golden summaries, injection canaries | a person | no |
| `notebooks/` | Committed notebooks a person runs off this machine, on hardware the runner does not have. Instructions only - never weights, never a token, and nothing in CI runs them (Guardrail #2) | a person | no |
| `docs/` | The canonical knowledge. Agent memory | a person | no |
| `TODO/` | Active plan-docs. Working material, never authoritative | a person | no |

`backend/tests/conftest.py` owns pytest lifecycle isolation and shared contract
fixtures. Tests import reusable helpers directly from `backend/tests/support/`:
paths, config copies, planted canaries, local git origins, ledger writers,
native compaction and the real source-text and search-encoder services. Fixture
files stay under `tests/fixtures/` and are read inside tests, not during
collection.

## The uncommitted map

These exist on a developer machine and in CI. None is ever committed.

| Path | Why not |
| --- | --- |
| `backend/models/` | GGUF weights. 2.4 GB and 4.8 GB, against a 100 MB per-file ceiling |
| `backend/bin/` | llama.cpp binaries, ~45 MB. Downloaded, not authored |
| `backend/var/` | Run intermediates and caches. The committed record of a run is the digest plus the `state/` rows, never the workings |
| `services/summary_evaluator/var/` | Downloaded model assets, a separate optional model environment and disposable capture output; never published or committed |
| `services/text_analysis/spacy/.venv/` | Locked text-analysis environment plus selected spaCy model packages; reproducible from the manifest, lock and committed wheel destinations |
| `services/text_analysis/gliner/.venv/`, `services/text_analysis/gliner/var/models/` | Locked standalone GLiNER API environment and downloaded configured GLiNER snapshots; never published or committed |
| `backend/var/summary-generator-tests/` | Caller-owned summary API response, private event and Markdown report; never published or committed |
| `backend/var/article-illustrator/` | Staged image model assets and offline comparison reports; never committed or staged for the digest site |
| `backend/var/summary-eval-tests/` | Comparison caller's same-run receipts, phase evidence, escaped report and native logs; never published or committed |
| `backend/var/evidence/` | Inside `backend/var/`, and named here because a person has to find it. One file per scored item, holding the article text and the summary a human labeller must read. Article bodies are not ours to republish, so this one is uncommittable on principle rather than on size |
| `backend/var/council/` | Inside `backend/var/`, and named here for the same reason. **Everything one judging night carries between its jobs, and the only thing it carries**: the workflow uploads this directory and nothing else, so a file a tenant writes outside it is thrown away with the runner. One date a directory, and inside it a slot each for what was picked, what was judged, what the units measured and how each unit ended. A file is named `<date>-<tenant>-<unit>`, so eight units cannot land on one path and a file merged out of eight artifacts still says who wrote it. Nothing here is ever committed - a drawn row carries no verdict yet and the units rewrite it, while a row reaches the `content-similarity-judge/pair-verdicts` ledger once, through the ledger door, already judged, and is never edited afterwards |
| `frontend/build/` | The built bundle. Pages rebuilds it from source on every deploy |
| `frontend/static/assist/wasm/` | The ONNX Runtime files on-device search loads, copied from the installed library's package by `frontend/scripts/stage-onnx-runtime.ts`. A copy is not a source |
| `frontend/static/digest/` | Staged from `frontend/public/digest/` at build time. A copy is not a source |
| `frontend/static/lab/` | Staged at build time from the committed report pages under `frontend/public/lab/` and the design tokens and frame styles they link. A copy is not a source |
| `frontend/static/state/` | Copied at build time from compact indexes and their named files for ledgers enabled in `config/ledgers.json`. A copy is not a source |

Deleting any of them costs a re-download or a rebuild and nothing else. That is
the test for whether something belongs here.

## Where the confusing ones sit, and why

**`state/` is top-level because nothing else could hold it.** It is written by a
machine, it must survive a fresh checkout, and a reader sees only what the site
build copies out of it. Each of the other candidates fails on one of those three:

| Candidate | Fails because |
| --- | --- |
| `backend/var/` | Gitignored, so the next run would find nothing |
| `frontend/public/` | Published whole, so every ledger would be served to a reader and count against the 1 GB site cap |
| `config/` | Human-edited. A machine appending to a file a person owns invites a merge conflict every run |
| `backend/` | Source. A ledger is not code, and a Python package is not a database |

**One file under `state/` is written by a person, not a machine.**
`state/labels.csv` holds human faithfulness labels, appended one keystroke at a
time by the label queue in `services/label-items`. It sits with the other ledgers
because it is read the same way - joined to the eval ledger on
`output_digest`, never served, and it must survive a fresh checkout. It is the
one exception to "written by a machine", and it is deliberate: the point of the
file is that no machine wrote it. See
[../concepts/evaluation.md](../concepts/evaluation.md).

The similarity holdout marks were the second, until a program took the writing
over: a labeller still reads two articles and marks them one story or two, and
that mark is the fixed floor the merge line has to stay above, but
`services/content-similarity-judge/src/build-holdout-sheet-cli.ts --harvest` now saves each labelling through
`@idhazh/ledger-file-writer`, under `state/raw/content-similarity-judge/holdout-pairs/`, and
the gardener packs it under `state/compact/content-similarity-judge/holdout-pairs/`.
No workflow writes the marks - a person runs the harvest, and `note` says who
made each mark. See
[../how-to/label-the-similarity-holdout.md](../how-to/label-the-similarity-holdout.md).

**The text those labels judge lives under `backend/var/evidence/`, not under
`state/`.** A label is our own words about an item and is ours to commit. The
article it judges is somebody else's and is not, so the two are stored apart
even though one is useless without the other. The run writes the evidence, the
work job uploads it as an artifact with a deadline, and a fresh checkout has
none of it - which is the intended cost. See
[../how-to/label-the-faithfulness-queue.md](../how-to/label-the-faithfulness-queue.md).

**`corpus/` holds that same article text, committed, and it is the one place in
this repository that does.** The rule against republishing article text protects
the published surface, and nothing renders the corpus, links to it, or serves it.
Two
consequences follow and neither is hidden. This repository is public, so those
bytes are readable by anyone. And because git history is append-only, bounding
the repository means rewriting history - which is what
the `history` job of `.github/workflows/idhazh-gardener.yml` does, and why section 7 carries exactly one
force-push exception. See
[../architecture/publishing/idhazh-gardener.md](../architecture/publishing/idhazh-gardener.md).

It is not under `state/`, because `state/` is append-only ledgers whose rows are
independent; a corpus is a fixed window that evicts, so the union
of two rolls is a file holding rows the roll already threw out. It is not under
`backend/var/`, because that is gitignored reproducible run output and an article
window has to survive a fresh checkout.

`corpus/harvested-articles/` is the configured root of the live collection.
Its `corpus.meta.json` names the verified, LF content-addressed parts under
`active/`. Its `corpus-squash.meta.json` is the separate Gardener-only history
checkpoint. Frozen examples and reference datasets are siblings, not part of
this collection. The [API reference](harvest-corpus-api.md) owns the location,
admission and monthly replacement rules.

The Pages workflow uploads `frontend/build` and nothing else, so `state/` cannot
reach a reader even by accident. Ordinary panels use their staged compact
copies; the Data explorer may read compact files from the configured repository
in the browser ([../architecture/publishing/how-the-query-door-answers-a-written-question.md](../architecture/publishing/how-the-query-door-answers-a-written-question.md)).

**Nothing sits between the two halves any more.** `schemas/` did until
2026-09-23: 66 generated JSON Schemas, top-level because neither half owned
them. It went with `frontend/src/contracts/`, and what crosses the boundary now
is six names copied by hand into two `frontend/src/lib/server/` modules, held in
step by three backend tests
([../architecture/contracts/schemas.md](../architecture/contracts/schemas.md)).
`frontend/src/lib/payload/types.ts` is the larger mirror, still written by hand,
and that page says what binds it.

**`frontend/public/` is committed pipeline output, not source.** The backend is
its only writer; the site only renders what is already there. That is the whole
interface between the two halves.

## What is deliberately not a directory

- **`evals/`** - folded into `state/`.
- **`docs/architecture/decisions/`** - there is no ADR directory. A decision is
 recorded in the living doc it impacts, as a `## Design rationale` or
 `## Rejected alternatives` section on that page (section 5).
- **Anything empty.** A directory is created when real code is about to land in
 it. An empty module "for later" is a section 9 anti-pattern.

## Design rationale

Independent callers belong in top-level `tools/` because neither their language
nor the workflow that invokes them makes them part of an API implementation.
Their own contracts and tests stay beside their entrypoints. Backend-specific
utilities remain in `backend/utilities/`; service-specific setup, supervision
and operation scripts remain in their native service package. Reusable
libraries remain in `packages/`.

The retained generation experiment does not require a new client package or
manifest. Its writer declares its own fixed event source, and the generator
caller imports each schema from its defining module rather than an export-only
redirect. Source placement changes neither logical event identities nor the
configured private output directories.

Splitting committed machine output (`state/`, `frontend/public/`)
from committed human input (`config/`, `docs/`, `tests/`) is the decision the
rest of this page falls out of. The alternative - one directory holding both -
means a run appends to a file a person is editing, and every run risks a
conflict on work nobody asked it to touch.

`evals/` was folded into `state/` because two top-level directories were
answering the same question: what does a run leave behind for a later reader?
One answer, one place.

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| Ledgers under `backend/var/` | Gitignored. The next run would start with no memory at all. |
| Ledgers under `frontend/public/` | Published to a reader, and counted against the 1 GB site cap, for data no reader wants. |
| A top-level `schemas/` of generated JSON Schemas | Deleted 2026-09-23. It held 66 files, 61 of which were read by nothing but the gate that checked they had been generated, and it put a regenerated diff in front of about one reviewer in ten. |
| Keeping `evals/` as its own top-level directory | A second answer to a question `state/` already answered. |
| A shared workflow step under `backend/utilities/` | `backend/` is the producer, and a step only GitHub Actions runs is not producer code. Filing it there puts a runner detail inside the installable package and hides it from the workflow that calls it. |
| Leaving the step duplicated in both jobs | Two copies of a retry loop, neither executable by a test. The copies had already drifted in two log strings. |
| A `decisions/` directory of ADR files | A decision filed away from the thing it governs is a decision the next reader does not find. |

## See also

- [documentation-structure.md](documentation-structure.md) - the tiers inside `docs/` and where a new statement goes.
- [../concepts/pipeline-loop.md](../concepts/pipeline-loop.md) - what one run leaves for the next, and why nothing under `state/` is served.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - where a persisted shape is declared, and what binds the frontend's copy of one.
- [../architecture/publishing/layout.md](../architecture/publishing/layout.md) - the shape inside `frontend/public/digest/`.
- [../how-to/run-the-pipeline.md](../how-to/run-the-pipeline.md) - which of these paths the production stages touch.
- [../../CLAUDE.md](../../CLAUDE.md) - section 3 (topology), section 4 (dependency rules), Guardrail #1.
