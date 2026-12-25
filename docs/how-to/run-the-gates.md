# Run the Gates

**Last Updated**: 2026-12-25
Set up a machine, then run every check `CLAUDE.md` section 8 asks for before a
merge. This page owns the project's actual gate commands; the neutral PR
lifecycle that calls for them is
[ship-a-pr.md](ship-a-pr.md).

A count printed by a command below shows the shape of its output, not a target.
It moves as the repository grows.

## Select local checks and let CI verify the change

Use the shared launcher from `frontend/`. It requires Node 22.18 or newer and
the existing development environment. Inspect the selection before running it:

```powershell
npm run test:changed -- --list
npm run test:changed
```

The selector includes committed changes against `origin/main`, staged edits,
unstaged edits and untracked files. Use `--base <ref>` for a different base.
Every selected group prints the path and reason that selected it. Shared
contracts, config, styles, layouts and dependencies expand coverage. An unknown
path or an unreadable base selects broader coverage, never an empty pass.
`scope` checks whitespace and the changed paths under `state/`, then selects the
jobs that follow.
Documentation-only changes stop there unless a test reads the document.
For code changes, `gates` runs the full Python suite, lint and type checks.
It adds the native Bun suites only when their packages or shared inputs change.
Changes to native Digest Work, Publisher, visual compilation or digest
projection select the same Bun gate. It runs each package's checks and
recorded-input tests without dispatching a content workflow.
`site` type-checks and builds the real site once, checks the Pages size limit
and published Parquet columns, and runs one browser smoke against that build.
It runs frontend logic and tooling tests only when selected.
`lint-workflows` runs only when a workflow or action file changes, and checks
that GitHub can read every workflow file ([Workflow-file lint](#workflow-file-lint)).

| Group | What it checks | Preparation |
| --- | --- | --- |
| `backend` | Named module and integration tests, or the full backend for shared or unknown inputs; ruff and mypy | Existing Python development environment |
| `logic` | Verified build-independent frontend functions | No site build, preview server or Chromium. A few specs run the Python backend to file a night or read a schema |
| `reader` | A representative reading journey and shared layout | Canary build |
| `console` | One real ledger query, answer and chart interaction, plus independent telemetry-month recovery | Canary build |
| `offline` | Cached reading and service-worker retirement | Canary build |
| `archive` | A representative archive-to-day navigation | Canary build |
| `model-search` | Real search startup/query and an independent recovery boundary | Canary build |
| `publishing` | Representative payload transport and hostile-input browser boundaries | Canary build and Python |

For the inner loop, request a group or one existing spec explicitly. Such a
result certifies that selection, not every check the automatic selector chose:

```powershell
npm run test:changed -- --group logic
npm run test:changed -- --group console
npm run test:changed -- --spec archive.spec.ts
npm run test:changed -- --mode real --spec reading-page.spec.ts
```

`--group browser` selects all frontend groups; `--group all` adds the backend
and the tooling tests.
Choose group flags or spec flags for one invocation, not both. Several spec
flags can select tests from different groups.
A real-build run requires `--spec reading-page.spec.ts`, so
canary-dependent console assertions cannot accidentally run against real data.
Keep the section 11 browser smoke for a published-site change.

For a producer-to-reader claim, separate deterministic coverage from live
generation evidence. Carry only the producer's serialized outputs into a fresh
publisher tree, run ordinary assembly and check the named asset, payload and
inventory together. Feed that exact asset to the native reader; a separately
authored successful page cannot prove the handoff. Extend the existing reader
journey for the affected artifact and its distinct recovery boundary rather
than adding presentation matrices. Deliberately missing responses are named
expected failures; unrelated console errors and missing files still fail.

The launcher checks the dependencies the selection needs before waiting for a
test slot. A logic-only run does not probe Python packages or run pytest. It
uses the existing Python standard-library lock helper for coordination only.
A few logic specs still run the backend: they file a fixture night through the
ledger door, build the canary day or read a contract schema, so the Python the
launcher names needs the backend installed and `services/serve-pipeline-apis`
and `services/cluster-stories` need their locked Bun packages installed, as
CI's site job installs them before `test:logic`. Specs that generate a canary
day also need the frozen CPU search-encoder install below. The real site build
does not start that service. Specs that file the canary's fixture rows also
pack them with the Gardener and file its Pages and Live telemetry run records
through their services, so `services/gardener`, `services/pages-publication`
and `services/live-telemetry` need their locked Bun packages installed too.
The tooling self-tests run when the test infrastructure changes, or with
`--group all`; they are not added to every frontend run. Browser preparation
still needs the Python producer. The launcher honors `IDHAZH_PYTHON` or
`--python <path>`.
It clears inherited data-root overrides and `PYTEST_ADDOPTS`. A missing or stale
canary build is prepared automatically: canary day, canary site, then selected
browser tests. Each checkout runs one check at a time, because its build and
reports are shared: logic-only runs queue on `backend/var/checks/logic.lock`,
everything else on `backend/var/checks/build.lock`. A run that is not
logic-only then also takes one of the machine-wide seats (see "Running the
gates when the machine is shared"). Neither lock fails a run: a caller that
waits out the lock's timeout runs anyway.

Every normal `npm run build` captures its mode, source inputs and build
environment after staging and before compilation. Starting a build invalidates
its previous completion record. Completion verifies the same inputs, then
records static output and SvelteKit preview output outside the published tree.
A source edit during compilation cannot certify the old output. Browser
tests refuse an unrecorded, wrong-mode or stale build. Preview never adopts an
existing server. `PREVIEW_PORT` remains the override for a port collision.

Private Voices fixtures reuse that verified build's compiled server and client
output. A separate SvelteKit `Server` prerenders the real route with the
fixture's unpublished source census and packed feed records. Only the generated
page, its dependencies and published ledgers are served. Changing a native
record does not require compiling the source again. The console window
fixtures still compile their fixed named source inventory.
A removed item-health file returns HTTP 404 even when a held request resumes
during a state transition. Other filesystem errors still fail the private preview.

Python Git fixtures also use short generated project-owned paths. A session
discovery ceiling prevents an uninitialized child directory from finding the
real checkout. Shared fixture helpers refuse uninitialized repositories and name
their generated bare origin with Git's top-level `--git-dir`. This is the
[documented explicit operation](https://git-scm.com/docs/git-config#Documentation/git-config.txt-safebareRepository),
not a change to inherited `safe.bareRepository=explicit`. Never lower that
security control to make fixture tests pass. Install this checkout's package in
an isolated environment before tests that invoke its console entry point.

Backend pytest fixtures start each test with `GITHUB_RUN_ATTEMPT=1`, independent
of the hosting CI attempt. Tests that exercise reruns explicitly set their own
attempt after fixture setup. Production still reads the platform's attempt.

Every backend test that cleans source text calls the real TypeScript cleaner. A
session fixture starts the source-text routes once per pytest worker, on an
ephemeral loopback port, from `services/host-probes/test/serve-source-text-api.ts`,
and points the Python client at it for the test; nothing is mocked and the committed
listener address is never used. This needs Bun and the machine runtime: run the shared
[machine APIs setup](../../.github/actions/machine-apis/action.yml) (it installs
`packages/common-contracts`, `packages/ledger-file-writer`, `services/serve-pipeline-apis`,
`services/host-fingerprints`, `services/task-performance` and `services/host-probes`).
Without it the first test that cleans text stops with the listener's startup error.

The CSS and publication contract bindings also run the real native consumers.
Install their locked dependencies with `npm ci --ignore-scripts --prefix frontend`
and `npm ci --ignore-scripts --prefix tools/check-publication`. The native gate
also checks and tests the publication package when its inputs change. The
named-day check additionally imports the guardrails configuration reader. Install
its locked dependencies with `bun install --frozen-lockfile --cwd services/model-guardrails`.
This adds no bytes to the published site.

Every backend test that encodes text through the search encoder runs the real TypeScript
process the same way. A session fixture starts
`services/text-encoder/test/serve-search-encoder.ts` once per pytest worker, only when a
test asks for it, on an ephemeral loopback port. Such a test requests
`real_search_encoder`, which points the Python client at that process and exports the
binding a wrapped command would carry. The committed model loads from disk and nothing
downloads. This needs the machine APIs setup above and the package's frozen install,
`bun install --frozen-lockfile --cwd services/text-encoder` (with
`ONNXRUNTIME_NODE_INSTALL=skip`, as the `gates` job runs it). Without it the first such
test fails with that instruction; it never skips.

Run records under `backend/var/checks/` hold the source fingerprint, selected
groups and specs, exit status, step durations, test counts and queue/startup
time separately. Logic and browser reports use separate output directories.
A matching completed run is reused. Its input fingerprint combines Git's
committed tree object, the binary diff against `HEAD`, and the contents of
non-ignored untracked files. The launcher does not enumerate committed paths.
A source, test, fixture or documentation edit invalidates the record. Generated
output is ignored by Git and has its own build fingerprint.
A caller joining the same active run waits for that attempt, not an old pass.
Only an explicit `--fresh` reruns unchanged completed inputs. A failed or
interrupted run is never reported as success, and collection-only or all-skipped
reports cannot certify a change. Inspect status instead of relaunching:

```powershell
npm run test:changed -- --status
```

The group inventory names each spec and refuses a missing named file. Add a
new spec to `test-groups.ts` in the same change; no test-directory walk discovers
it. Its tests also prove
that shared and unknown paths select broader coverage. New dependencies between
areas need a selector regression test, not only a new group label. The selector
lives in `frontend/scripts/test-scope.ts`; the group inventory lives beside it
in `test-groups.ts`. CI uses the selector for the build-independent frontend
tests and tooling, not to choose browser journeys.

Build-independent machine arithmetic (`console-host-spans`, `console-machine-cards`,
`console-machine-split`, `console-machine`) and token-file checks belong to
`logic`, despite their filenames. A change confined to one of those specs needs
no canary build or preview server. Logic checks generate any temporary fixture
they read; they never depend on an earlier site or canary build.
The selector job and the backend test job declare the same Node version,
because backend selector tests execute that TypeScript selector. The backend job
does not install frontend packages for it; the selector uses Node's built-ins.

`ciAnswer` uses each PR or push's changed paths. `code` selects the two
application jobs. `bun` selects the native packages for changes to their
code, configuration, contracts, recorded fixtures or workflow wiring.
`logic` and `tooling` select the corresponding frontend tests. `unieval` runs
the standalone Python suite and cross-language wire check on Linux. `gardener`
runs the Gardener package's check and tests in a job
of their own, for changes to `services/gardener/`, the shared contracts, the
listener host `services/serve-pipeline-apis/`, the machine recorders
(`services/host-probes/`, `services/host-fingerprints/` and
`services/task-performance/`), the ledger writer `packages/ledger-file-writer/`,
`config/gardener/`, `config/gardener-service.json`, `config/hono-server.json`,
`config/host-fingerprints.json`, `config/host-probes.json`, `config/idhazh.json`
and `config/ledgers.json`.
`workflow_files` selects the workflow-file lint when a path under
`.github/workflows/` or `.github/actions/` changes. Dispatch
and unreadable ranges select all these checks. A document named in
`frontend/scripts/doc-test-inputs.ts` is a test input, not a docs-only edit.

The UniEval job also runs the production saved-score caller with one
project-authored pair. That check downloads the declared models and uses
both owned APIs. The Python suite still runs offline.

For planner allocation or digest preflight changes, run the focused native
`partition.test.ts`, `feed-ingest-plan-outputs.test.ts`,
`feed-ingest-plan-workflow.test.ts` and `build-digest-selected-artifact.test.ts`
from `services/feed-ingest-plan`. These exercise allocation, verified selection,
empty-worker skipping and refusals without starting an inference model.

**A push to `main` keeps the run it started.** A pull request cancels its own
older run, because a newer commit supersedes it. A push does not, and the two
rules are linked: `scope` answers from each push's own changed paths, so a
documentation push that cancelled a code push would leave that code with no
verdict on the trunk - the surviving run checks nothing, correctly, because
nothing in its own range needed checking. The cost, stated rather than implied: several pushes
landing together now run several suites at once instead of one, against the
account's twenty concurrent jobs (`CLAUDE.md` Guardrail #2).

**The pipeline's own pushes start no run at all.** A commit pushed with the
workflow token does not trigger another workflow, which is GitHub's loop guard
rather than a filter this repository wrote. So the daily digest, visuals and
state commits cost nothing here, and digest publication and backfill run the
[native named-day gate](../architecture/publishing/what-stops-a-broken-day-being-published.md)
before their own commit because `ci.yml` never sees it.

A contract change selects both languages. The frontend hand copies are held
by the binding tests listed in the
[contract guide](../architecture/contracts/schemas.md#what-holds-the-copy-in-step),
which run inside the backend group. Check named historical days explicitly;
the real site build and smoke do not certify the whole archive.

### Independent Python service contracts

Project bindings: the standalone UniEval summary evaluator (`services/summary_evaluator`)
uses its own CPython 3.12 environment and manifest. Its frozen environment
installs the sibling `local_api_host` path dependency; the evaluator's strict
type path includes that package, and the offline suite exercises it through the
UniEval adapter. Validate both locks without installing before preparing the
environment:

```powershell
uv lock --locked --project .\services\local_api_host
uv lock --locked --project .\services\summary_evaluator
```

Inspect the shared selection without changing its selector, prepare `@idhazh/summary-eval`
for the cross-language UniEval JSON Schema parity check (`tests/check_unieval_wire_schemas.ts`),
then run from the service directory:

```powershell
npm --prefix .\frontend run test:changed -- --list
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\tools\summary-eval
Set-Location .\services\summary_evaluator
uv sync --frozen --group dev
uv run --frozen python .\scripts\prepare-unieval-resources.py --root '..\..'
uv run --frozen ruff check src tests scripts
uv run --frozen mypy src tests
uv run --frozen pytest tests
```

On Windows hosts where registry downloads fail through uv, keep the same
service interpreter and environment. Export the frozen registry requirements,
verify their hashes with pip, then install the already-declared local packages
without resolving another dependency set. From the repository root:

```powershell
New-Item -ItemType Directory -Force .\services\summary_evaluator\var | Out-Null
uv export --project .\services\summary_evaluator --frozen --group dev --no-emit-project --no-emit-package local-api-host --output-file .\services\summary_evaluator\var\checks-requirements.txt
.\services\summary_evaluator\.venv\Scripts\python.exe -m ensurepip --upgrade
.\services\summary_evaluator\.venv\Scripts\python.exe -m pip install --require-hashes -r .\services\summary_evaluator\var\checks-requirements.txt
.\services\summary_evaluator\.venv\Scripts\python.exe -m pip install --no-deps -e .\services\local_api_host -e .\services\summary_evaluator
uv pip check --python .\services\summary_evaluator\.venv\Scripts\python.exe
Remove-Item -LiteralPath .\services\summary_evaluator\var\checks-requirements.txt
```

After that successful check, add `--no-sync` to local `uv run` verification
commands so they use the checked environment. The manual scoring workflow keeps
its frozen uv preparation. No lock, model extra, backend installation or
destination changes.

Keep local `link:` resolutions in committed Bun locks POSIX-separated,
including nested dependencies. Windows paths that install locally can fail
on the Linux runner that actually scores summaries.

The default `summary_evaluator` dependency set includes the pinned tokenizer and
sentence-rule libraries for UniEval, without the backend or the `model` extra.
Preparation fetches only those named resources, not PyTorch or T5 weights. The
[UniEval run guide](run-unieval-evaluation-api.md) owns model preparation and
prediction capture (`scripts/capture-unieval-recordings.py`).

Runtime ASGI cases (`test_unieval_api.py`, `test_scorer_trace_isolation.py`,
`test_server_lifecycle.py`) compose the real FastAPI lifespan, owned
multiprocessing pipes and recorded predictions at the model boundary under the
socket guard (Unix-domain sockets only). Windows asyncio requires an internal
TCP socket pair and skips those ASGI cases under the socket guard; record that
platform limitation rather than weakening the guard, and run the complete
offline service suite on Linux when changing ASGI or worker lifecycle code.
The dedicated manual `summary-eval-tests.yml` workflow exercises live generation,
`services/faithfulness-scorer` and `services/summary_evaluator` separately; the
[manual procedure](run-hhem-evaluation-api.md) owns dispatch and live evidence.

### Independent text-analysis service

The multilingual text-analysis package has its own CPython 3.12 environment,
manifest and frozen lock. Generate and then verify its lock without installing:

```powershell
uv lock --project .\services\text_analysis\spacy
uv lock --locked --project .\services\text_analysis\spacy
```

Do not install, import, lint, type-check, start or load this service locally.
The [operator guide](run-spacy-tests.md) owns manual dispatch and result
inspection. The manual workflow is not a functional gate or a test suite:
it prepares both providers, sends one spaCy analysis request and concurrent
GLiNER NER/classification requests for the same source, and reports their
independent native results. Native GLiNER operations still share one model
and execute serially. The report does not claim recognition quality.
The [explicit GLiNER checks](#independent-gliner2-api) exercise native schemas,
application refusals and shared-host construction on Linux without downloading
weights or running inference.

### Independent GLiNER2 API

The provider has its own CPython 3.12 manifest and frozen lock under
`services/text_analysis/gliner/`. Neither its production nor its development
dependencies import spaCy model, settings or feature logic.
Executable validation of the pinned SDK's native schemas requires the
existing model extra; the
[dependency reference](../architecture/text-analysis/gliner-api.md#dependency-cost)
explains its tensor-runtime import. This does not require prepared weights
or inference.

Verify the named lock without installing a provider:

```powershell
uv lock --locked --project .\services\text_analysis\gliner
```

Follow the text-analysis no-local-provider-execution rule above. Do not install,
import, lint, type-check or start this provider on the developer host.
The [independent API guide](run-ner-api-tests.md) describes Linux preparation and
manual result collection. The reporting workflow does not run provider or
host regression suites, and does not produce JUnit evidence. Inspect the
shared changed-test selection and follow applicable ordinary CI gates
independently. A result observation is not a test pass.

These checks are not part of routine CI. Run them on demand on allowed Linux
when the provider changes. From `services/text_analysis/gliner/`:

```bash
uv sync --frozen --extra model --group dev
uv run --no-sync ruff check --config pyproject.toml src tests
uv run --no-sync mypy --config-file pyproject.toml src tests
uv run --no-sync pytest -c pyproject.toml tests
```

These are real SDK schema/validation and model-free application checks,
without weights, inference or internal extraction mocks. They include
current (`2026-12-17`) and exact previous (`2026-11-10` and `2026-11-08`)
settings, independent output controls, native record metadata/capability
refusals, empty-root handling and caller configuration schema binding.
The TypeScript caller checks (`tools/text-analysis-caller`) run automatically
in CI's selected Bun gate.
Use the existing reporting workflow separately on the exact candidate
after applicable CI passes to observe real native entity/event extraction
and independent classification. That observation does not establish
recognition accuracy or replace the contract suite.

The [API reference](../reference/gliner-api.md) owns payload and configuration
details; the [architecture](../architecture/text-analysis/gliner-api.md) owns
native lifecycle and diagnostic safety.

### Log calls in TypeScript

Every line a TypeScript process logs goes through `writeEventLine`,
`writeLogLine` or `writeLogText` in `packages/common-contracts`
([run log](../reference/serve-pipeline-apis.md#run-log)). CI fails on any other
use of `console`, `process.stderr`, `Bun.stderr` or a write to file descriptor 2
in the folders the check names. `process.stdout` stays free for results a later
step reads.

```powershell
npm ci --ignore-scripts --prefix .\tools\check-log-writes
npm run --prefix .\tools\check-log-writes check
```

### Independent TypeScript packages and services

Use Bun 1.5.0 or newer; the workflows take the newest release. Internal
packages are `link:`
dependencies: Bun links the sibling's source folder and does not install the
sibling's own dependencies, so install every package you run.
`frontend` and `tools/check-publication` are installed with npm and keep
`file:`, which npm links the same way. Regenerate lockfiles on Linux.

For changes to the summary evaluation caller (`tools/summary-eval`) or
standalone faithfulness scorer (`services/faithfulness-scorer`), install locked
dependencies, then run:

```powershell
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\services\serve-pipeline-apis
bun install --frozen-lockfile --cwd .\packages\ledger-file-writer
bun install --frozen-lockfile --cwd .\services\host-fingerprints
bun install --frozen-lockfile --cwd .\services\host-probes
bun install --frozen-lockfile --cwd .\services\summary-generator
bun install --frozen-lockfile --cwd .\tools\select-runtime-release
bun install --frozen-lockfile --cwd .\tools\ai-pipeline-experiment
bun install --frozen-lockfile --cwd .\tools\summary-generator-caller
bun install --frozen-lockfile --cwd .\tools\summary-eval
bun install --frozen-lockfile --ignore-scripts --cwd .\services\faithfulness-scorer
bun run --cwd .\tools\summary-eval check
bun run --cwd .\tools\summary-eval test
bun run --cwd .\services\faithfulness-scorer check
bun run --cwd .\services\faithfulness-scorer test
```

Both suites run automatically in CI (`other_services` and `faithfulness`),
verifying strict Zod v4 contracts, JSON Schema wire parity, loopback HTTP
orchestration, sibling failure isolation and escaped Markdown reporting without
downloading model weights.

For changes to the manual text-analysis caller (`tools/text-analysis-caller`),
install `@idhazh/common-contracts` and the caller package, then run:

```powershell
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\tools\text-analysis-caller
bun run --cwd .\tools\text-analysis-caller check
bun run --cwd .\tools\text-analysis-caller test
```

For changes to the article illustrator or its prompt profiles, run:

```powershell
bun run --cwd .\tools\article-illustrator check
bun run --cwd .\tools\article-illustrator test
```

The CI suite validates selection, paired request inputs, workflow
handoffs and the offline report without downloading model assets. The
[manually dispatched workflow](compare-digest-illustrations.md#run-on-hosted-workers)
measures both pinned models on separate workers.

Check the CPU archive selector and the TypeScript serving task that uses its
release evidence. These tests use recorded metadata and local byte fixtures;
they do not start a model:

```powershell
bun install --frozen-lockfile --cwd .\tools\select-runtime-release
bun run --cwd .\tools\select-runtime-release check
bun run --cwd .\tools\select-runtime-release test
bun test --cwd .\services\llama-serving .\test\prepare-native-assets.test.ts
```

The [runner runtime](../reference/ci-model-runtime.md) owns the selection
and verification rules.

For the scratch-only corpus harvester, inspect the shared changed-test
selection from `frontend/`, then run its native intake, rolling-window and
route checks together. The real Article and persisted-format bindings use
the named backend contract test; no production digest or writer is dispatched:

```powershell
bun install --frozen-lockfile --cwd .\services\harvest-corpus
bun install --frozen-lockfile --cwd .\services\gardener
bun run --cwd .\services\harvest-corpus check
bun run --cwd .\services\harvest-corpus test .\test\corpus-window.test.ts .\test\corpus-api.test.ts
bun run --cwd .\services\serve-pipeline-apis check
bun run --cwd .\services\serve-pipeline-apis test .\test\listener-settings.test.ts .\test\check-api-dependencies.test.ts
.\.venv\Scripts\python.exe -m pytest -n 0 backend/tests/contracts/test_corpus_typescript_bindings.py
```

The harvester's test of the Gardener's checkpoint reading imports that code, so
its type check and tests need the Gardener package installed. CI installs the harvester
before backend binding checks and runs its native suite with the normal selected
Bun gate. The [API reference](../reference/harvest-corpus-api.md) owns formats,
bounds, scratch evidence and the publication boundary.

For the Gardener (`services/gardener`), install the contracts, every package
it imports (the delivery, the ledger writer, the listener host, the host fingerprints, the
task performance recorder and the host probes) and the package itself, then check and test it. The
package's own check and tests run in the `gardener` job; the `gates` job installs it too,
because some backend tests compact with the real Gardener. It also installs
`services/pages-publication` and `services/live-telemetry`, through which the canary
files its run records. The
control-evidence tests write real native Parquet with the host listener's own handlers,
so `services/host-probes` must be installed too, and the append tests land through the
delivery package, which is why it is in the list:

```powershell
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\packages\data-delivery
bun install --frozen-lockfile --cwd .\packages\ledger-file-writer
bun install --frozen-lockfile --cwd .\services\serve-pipeline-apis
bun install --frozen-lockfile --cwd .\services\host-fingerprints
bun install --frozen-lockfile --cwd .\services\task-performance
bun install --frozen-lockfile --cwd .\services\host-probes
bun install --frozen-lockfile --cwd .\services\gardener
bun run --cwd .\services\gardener check
bun run --cwd .\services\gardener test
```

The suite reads the committed `config/gardener/` and builds every other input in
a temp folder, and no check reaches the network. The
[Gardener architecture](../architecture/publishing/idhazh-gardener.md#a-wake-in-order)
owns what the planner decides.

Feed-planner development and tests do not invoke Python or introduce Python
tests/helpers. Its isolated workflow does not install Python packages. Existing
repository-wide backend gates remain unchanged.

Inspect `test:changed -- --list` for affected surfaces, but do not execute its
Python-backed groups as a TypeScript development prerequisite. In each affected
package or service, run its declared `bun run check` and `bun test` commands.
Use actual Parquet readback and named recorded compatibility fixtures for
schema, footer, identifier and canonical-digest checks. These results do not
claim that a Python reader was executed. Persisted-contract changes still
follow the compatibility rules in `CLAUDE.md`.

For shared event and operation metadata, run the focused native flow and the
existing identity cases:

```powershell
npm --prefix .\frontend run test:changed -- --list
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun run --cwd .\packages\common-contracts check
bun run --cwd .\packages\common-contracts test .\test\metadata-flow.test.ts .\test\article-identity-compatibility.test.ts
bun install --frozen-lockfile --cwd .\packages\ledger-file-writer
bun run --cwd .\packages\ledger-file-writer check
bun run --cwd .\packages\ledger-file-writer test .\test\uuid.test.ts
```

The flow uses the real shared factories, codec and application reader with the
named selected-article recording. It checks distinct occurrences, unchanged
replay, parent/input relationships, state propagation and producer URI
validation without a source registry. It does not certify service work ownership, live delivery or a tracing
runtime. Ordinary CI installs the pinned codec dependencies through the
publication runtime and runs the full common/native suites. Browser callers
still use the independent observation-order module.

For planner entry-point changes, use the named native selection from the
repository root:

```powershell
npm --prefix .\frontend run test:changed -- --list
bun run --cwd .\services\feed-ingest-plan check
bun run --cwd .\services\feed-ingest-plan test .\test\plan-entry-points.test.ts .\test\plan-api.test.ts .\test\plan-cli.test.ts .\test\plan-engine.test.ts .\test\collection-http.test.ts .\test\feed-ingest-plan-http-client.test.ts .\test\feed-ingest-plan-supervisor.test.ts .\test\operation-logging.test.ts .\test\curate.test.ts
```

The shared selection lists affected surfaces; it does not execute Bun.
The backend suite's digest publication oracle also needs the frozen
machine API packages: shared hosting, host fingerprints and host probes.
CI installs them before Python tests so the oracle can run the real
recording handler without a listener or network access.
For the composed feed listener, install shared hosting before the native
assembly packages, using their frozen locks. Check the actual shared
server, native construction and named workflow dependants:

```powershell
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\services\serve-pipeline-apis
bun install --frozen-lockfile --cwd .\packages\ledger-file-writer
bun install --frozen-lockfile --cwd .\packages\data-delivery
bun install --frozen-lockfile --cwd .\services\host-fingerprints
bun install --frozen-lockfile --cwd .\services\host-probes
bun install --frozen-lockfile --cwd .\services\feed-ingest-plan
bun install --frozen-lockfile --cwd .\services\summary-generator
bun run --cwd .\services\serve-pipeline-apis check
bun run --cwd .\services\serve-pipeline-apis test
bun run --cwd .\services\host-probes check
bun run --cwd .\services\host-probes test .\test\serve-machine-apis.test.ts .\test\record-machine-api-events.test.ts
bun run --cwd .\services\feed-ingest-plan check
bun run --cwd .\services\feed-ingest-plan test .\test\serve-feed-apis.test.ts .\test\retain-api-profiles.test.ts .\test\independent-api-lifetimes.test.ts .\test\feed-ingest-plan-supervisor.test.ts .\test\safe-persist-http.test.ts .\test\feed-ingest-plan-workflow.test.ts .\test\feed-ingest-plan-report.test.ts .\test\feed-ingest-plan-finalization.test.ts .\test\feed-ingest-plan-host.test.ts
```

The bounded ownership oracle hosts the actual planning and machine
applications in separate Bun processes and drives their same served objects
through owned IPC and native in-memory HTTP dispatch. It verifies actual
PID/start pins, reciprocal restart, parent-pipe loss, held fetch/parse state
and retained native results. It adds no network-test matrix or production
test hook. Existing named listener/readiness checks retain their HTTP surface
and recorded source boundary. Existing
engine cases still cover uncertain startup/lookup/release replies and
cancellation during preparation. Failed startup retains reportable lifecycle
evidence and available log artifacts independently of a planner result.
These checks do not dispatch the data-writing workflow or prove live feed
delivery. The [server reference](../reference/serve-pipeline-apis.md) owns
configuration, current-task evidence and log semantics.

For host and shared-health route changes, include
`test/fingerprint.test.ts` in fingerprints, `test/probe.test.ts` in probes,
`test/api-routing.test.ts` in shared hosting and `test/plan-api.test.ts` in
the planner selection. Standard in-memory `Request`/`Response` dispatch checks
bind the exported paths, native payloads, old-path 404s and unchanged method
refusals. Keep the existing owned-child cases: uncached process identity and
the selected module's additional native readiness are both required.

For native API event changes, use the same declared checks and combine these
functional cases within each package invocation:

```powershell
bun run --cwd .\services\host-fingerprints test .\test\native-events.test.ts .\test\fingerprint-persistence.test.ts
bun run --cwd .\services\host-probes test .\test\native-events.test.ts .\test\probe.test.ts .\test\serve-machine-apis.test.ts .\test\record-machine-api-events.test.ts
bun run --cwd .\services\serve-pipeline-apis test .\test\server-events.test.ts .\test\supervise-http-child.test.ts
bun run --cwd .\services\feed-ingest-plan test .\test\safe-persist-http.test.ts .\test\feed-ingest-plan-finalization.test.ts .\test\serve-feed-apis.test.ts .\test\relay-feed-api-events.test.ts .\test\retain-api-profiles.test.ts .\test\plan-entry-points.test.ts
```

These are real handler/process and named-mirror checks, not source-constant
existence checks. They verify the
[API support matrix](../architecture/contracts/identity.md#native-api-support),
including disabled commands, retained profile operations, native delivery
before supervision and unchanged relay identity. Private profiles and
summarizer contents remain private. Reuse unchanged summarizer/workflow check
records only when their tested inputs are unchanged. Keep Linux-only native
API/process/lifecycle tests and the full suite in merge-candidate CI. CI no
longer installs optional Linux cache tools or runs RAM, copy, cache and
affinity proofs. Automatic native perf control/SIGINT and cache/affinity
measurement verification is retired; recorded parser cases do not replace
it. No live data-writing workflow or published-site browser gate is added.

The native package command supplies its declared timeout. Keep shorter
process deadlines and existing independent failure checks; do not raise
timeouts to retain repeated planning work.

For native source HTTP changes, add
`test/impit-transport.test.ts` to the service selection. It uses real Impit
under Bun against generated loopback responses, not live publishers:
gzip, Brotli and deflate decoding, decoded-byte cutoff, stalled-read
cancellation, pre-header ownership through native timeout or delayed headers,
manual redirects and native Firefox/Chrome wire headers. The pre-header cases
also verify ownership until headers or the native deadline settles.
Native total-body timeout is a separate API failure case; immediate socket
closure is not an additional API latency gate. Run it on Linux in
merge-candidate CI. Ordinary source tests keep their recorded HTTP boundary;
they do not access the open web.
The existing `ci.yml` gates job runs this oracle in the ordinary full service
suite on Linux with frozen dependencies. Its probe step also runs
`feed-probe.test.ts` and `feed-probe-cli.test.ts`, including real parsing,
catalog selection and recorded transport, not only their types.
The retired `source-transport-test.yml` workflow is not a gate or dispatch
target. A local native preparation or recording run does not replace ordinary
merge-candidate CI.

For planner file-input changes, also run the shared writer's `check` and
`test/planner-day-files.test.ts`. Combine `file-baseline.test.ts`,
`raw-day-members.test.ts`, `collection-http.test.ts`, `ledger-history.test.ts`,
`history-window.test.ts`, `health-fields.test.ts`, `planning-health.test.ts`
and `plan-cli.test.ts` in one service invocation. Add the actual changed
callers' native cases to that selection. `file-baseline.test.ts` starts a real
Bun child with Git unavailable, replays recorded source responses over the
real local APIs, edits and adds historical native files after capture, and
reads back selected metadata, selected text and health output. It also covers
standalone capture and the next UTC day. Ordinary planner fixtures do not
initialize a Git repository; Git fixtures belong to final delivery
checks, not execution readers. Full merge-candidate CI remains authoritative.
`plan-entry-points.test.ts` makes one successful request through the real
supervised API child and one through the actual awaited CLI in a Bun child.
Partitioning is enabled for the API and disabled for the CLI.
Formatting, validation, packing and lifecycle checks use bounded native inputs
at their own boundaries. They do not run the whole planner. Process failures
still use real children, and delivery checks still use generated local Git
origins.

The committed inputs under
`tests/fixtures/feed-ingest-plan/entry-points/` contain the API response,
health response, selected text artifact and five native ledger row transcripts
from the same verified API test. Its validated sparse progress also supplies
`tests/fixtures/feed-ingest-plan/report-events.json`. To replace them, set
`IDHAZH_CAPTURE_PLANNER_RECORDINGS=1` for that test, then unset it before
ordinary checks. The test reads actual Parquet output and validates each
transcript with its native row model before cleanup; it does not generate
another planner result. Ordinary runs only read these committed recordings.
`planner-output-recordings.ts` validates those existing models, writes actual
Parquet through the shared writer and builds file receipts from its results.
Each caller owns its writable directory. `plan-recordings.ts` creates no Git
history unless its caller needs that boundary; `fixture-git.ts` owns only
generated Git commands. Pure partition inputs live in
`partition-recordings.ts`, separate from the native writer/history helpers.

For a change spanning those helpers, run the following native selection instead
of the shorter entry-point selection above:

```powershell
bun run --cwd .\services\feed-ingest-plan test .\test\plan-entry-points.test.ts .\test\plan-api.test.ts .\test\plan-cli.test.ts .\test\plan-engine.test.ts .\test\collection-http.test.ts .\test\collection-work.test.ts .\test\feed-ingest-plan-http-client.test.ts .\test\feed-ingest-plan-supervisor.test.ts .\test\operation-logging.test.ts .\test\article-failure-retention.test.ts .\test\article-url-cleanup.test.ts .\test\early-age.test.ts .\test\feed-first-use.test.ts .\test\feed-lifecycle-http.test.ts .\test\feed-lifecycle-history.test.ts .\test\failure-evidence.test.ts .\test\feed-ingest-plan-outputs.test.ts .\test\feed-ingest-plan-report.test.ts .\test\feed-ingest-plan-finalization.test.ts .\test\request-report.test.ts .\test\run-policy.test.ts .\test\curate.test.ts .\test\partition.test.ts .\test\raw-day-members.test.ts .\test\ledger-history.test.ts .\test\health-fields.test.ts .\test\history-window.test.ts .\test\logical-completion.test.ts
```

Retain the revision, selection, host, executed counts and case/total times
outside the repository. Overlapping repair runs are not added to that final
selection's counts. Full safety, native writer, worker and process coverage
remains in CI.

The formatter input `tests/fixtures/feed-ingest-plan/host-report.json` was
captured by the real fingerprint API and native writer from the named Linux
inspection recordings in `tests/fixtures/host-fingerprints/linux-inputs.json`.
It conforms to `WorkflowHostFingerprintSchema`; its completed file receipt is
the writer's actual result. To replace it, use the host service's existing
fixture and `captureLocalFingerprint`, validate the declared report input and
save it before cleanup. The ordinary formatter test only loads this recording;
it neither probes live hardware nor writes hardware metadata.

For the manual planner's metadata integration, select its five named native
cases: `feed-ingest-plan-report.test.ts`, `feed-ingest-plan-outputs.test.ts`,
`feed-ingest-plan-workflow.test.ts`, `feed-ingest-plan-host.test.ts` and
`feed-ingest-plan-delivery.test.ts`, all under
`services/feed-ingest-plan/test/`. They use the real loopback fingerprint API,
actual Parquet bytes and generated local Git origins. The delivery cases
cover registered metadata permissions, verified current-run files and
failed-planner recovery; the shared data-delivery package covers Git delivery.
No live feed
or manual workflow dispatch is needed. Run the changed fingerprint service
and shared writer's native checks as well. A Windows fixture pass does not
certify live Linux hardware collection.

The former Python planner-model comparison is retired. Real planner compaction
is covered by `services/feed-ingest-plan/test/logical-completion.test.ts` and
`packages/ledger-file-writer/test/planner-maintenance.test.ts`. The existing
Python-to-TypeScript binding remains for Python-owned native shapes in
`backend/tests/contracts/test_native_typescript_bindings.py`. Python-owned ledger rows
are bound by `backend/tests/ledger/test_ledger_column_parity.py`, which starts two
Bun scripts and needs the frozen installs of `packages/common-contracts` and
`packages/ledger-file-writer`.
Hosted duration is measured by the CI step, not estimated as a passing gate.

For planner acquisition and maintenance changes, run the common contracts,
shared writer and planner `check` commands. In the writer, combine
`planner-maintenance.test.ts` and `planner-day-files.test.ts`. In the service,
combine `feed-ingest-plan-workflow.test.ts`, `feed-ingest-plan-supervisor.test.ts`,
`feed-ingest-plan-outputs.test.ts`, `feed-ingest-plan-finalization.test.ts`,
`feed-ingest-plan-delivery.test.ts`, `safe-persist-http.test.ts` and
`file-baseline.test.ts`. The workflow case loads configuration, starts a real
supervised HTTP child, retains the expected missing-history refusal, and
writes reports/artifacts with Git unavailable.
The unchanged file-baseline case retains nonempty recorded collection,
native Parquet and selected-text readback.
Keep full merge-candidate suites in CI.

The published-column check (`tools/check-publication`) also needs Bun and the
native writer packages. CI and publishing jobs share
`.github/actions/publication-runtime/action.yml`. For a local check, from the
repository root:

```powershell
bun install --frozen-lockfile --cwd packages/common-contracts
bun install --frozen-lockfile --cwd packages/data-delivery
bun install --frozen-lockfile --cwd packages/ledger-file-writer
bun run packages/ledger-file-writer/src/planner-file-validation-cli.ts --check-runtime
```

The final command proves imports and native request validation only. It does
not certify published files. The cases in `planner-maintenance.test.ts` refuse
corrupt Parquet and an escaping input path. Run them with
`bun run --cwd packages/ledger-file-writer test test/planner-maintenance.test.ts`.
Set `IDHAZH_PYTHON` to this checkout's installed Python environment.

This subsection stays here because it selects the local commands; format and
compatibility rules remain in the persistence contract.

The independent summary generator and full-analysis caller consume the
leased TypeScript serving API. Their local checks use recorded inputs, so no
live model asset, Python launcher or evaluator environment is required.
From the repository root, check the serving package, native API and callers:

```powershell
bun install --frozen-lockfile --cwd services/llama-serving
bun install --frozen-lockfile --cwd services/summary-generator
bun install --frozen-lockfile --cwd tools/summary-generator-caller
bun run --cwd services/llama-serving check
bun run --cwd services/llama-serving test
bun run --cwd services/summary-generator check
bun run --cwd services/summary-generator test
bun run --cwd tools/summary-generator-caller check
bun run --cwd tools/summary-generator-caller test
bun test ./tools/ai-pipeline-experiment/test/workflow-handoff.test.ts
```

The serve-litert server checks its replies against llama-serving's contract, and
the test tool links the machine APIs, so install each local package they reach:

```powershell
'packages/common-contracts','packages/ledger-file-writer','services/serve-pipeline-apis','services/host-fingerprints','services/task-performance','services/host-probes','services/llama-serving','services/serve-litert','tools/small-model-tests' | ForEach-Object { bun install --frozen-lockfile --cwd $_ }
bun run --cwd services/serve-litert check
bun run --cwd services/serve-litert test
bun run --cwd tools/small-model-tests check
bun run --cwd tools/small-model-tests test
```

The existing saved-handoff check also requires its locked shared metadata and
already declared root inference dependencies. Its TypeScript command stays in
`ai-pipeline-tests.yml`; run that same named selection locally.
On Windows, a cold child import can exceed Bun's default five-second test
timer. `bun test --timeout 120000` with that same named file gives the test
runner a two-minute startup allowance without changing an application,
model, listener or cleanup deadline. The Linux CI command keeps its existing
default.
The generator and caller cases use standard in-memory HTTP requests/responses,
recorded native/source boundaries, real JSDOM parsing and named private output
files under generated project-owned directories. They open no test sockets,
download no model and contact no external service.
The original native recordings and separate older `analytic_synthesis` handoff
remain unchanged. Full-analysis checks cover the current nullable format and
historical readback described in
[summary-generator-caller.md](../reference/summary-generator-caller.md#full-analysis-saved-events).
Pure summary responses and nullable native usage are checked independently.
Ordinary CI runs both complete native suites; `Saved workflow handoff` remains
in its existing workflow. Evaluator/workflow verification is explicit, as
described above. These checks do not dispatch either live
content workflow or prove new summary quality.

The pages publication API decides and records runs against real Git
repositories and recorded `gh` replies, so it needs no network. CI runs its
check and test with the other packages:

```bash
bun install --frozen-lockfile --cwd services/pages-publication
bun run --cwd services/pages-publication check
bun run --cwd services/pages-publication test
```

The live telemetry API builds and pushes snapshots from real ledger files into
real local Git repositories. CI runs it with the other packages:

```bash
bun install --frozen-lockfile --cwd services/live-telemetry
bun run --cwd services/live-telemetry check
bun run --cwd services/live-telemetry test
```

### Native text encoder

Run the shared [machine APIs setup](../../.github/actions/machine-apis/action.yml)
first, then use the encoder's frozen lock and targeted checks. Prepare the
verified artifacts outside the tests; the owned exchange reads them locally.
The encoder's frozen install must resolve the ledger writer's Parquet support
for Task Performance without borrowing dependencies from another workspace.

```bash
bun install --frozen-lockfile --cwd services/text-encoder
bun run --cwd services/text-encoder check
bun run --cwd services/text-encoder test
bun run services/text-encoder/scripts/prepare-assets.ts
bun run --cwd services/text-encoder test:owned
```

The `test` script also runs the search encoder's tests against the committed int8
model, so they need no prepared assets and download nothing.
`bun run --cwd services/text-encoder test:search-model` runs only its four
model-backed checks (a text alone against the same text inside crowds,
truncation at the cap, vector width and length, and the browser's token ids at the
punctuation boundaries); run it to prove the model loads and answers before a job
wraps a command in the process. A caller's tests that need a real search encoder
start `bun run services/text-encoder/test/serve-search-encoder.ts` from the
repository root, which serves on an ephemeral port and prints its origin, lease
and binding as one JSON line; closing its stdin stops it. The Python suite starts it
through its `real_search_encoder` fixture, described with the source-text one under
[select local checks](#select-local-checks-and-let-ci-verify-the-change).

Check the locked Bun faithfulness scorer contracts and pure-TypeScript ONNX
weight verifier offline, then prepare verified model assets and run the real
model and owned-listener checks:

```bash
bun install --frozen-lockfile --ignore-scripts --cwd services/faithfulness-scorer
bun run --cwd services/faithfulness-scorer check
bun run --cwd services/faithfulness-scorer test
bun run --cwd services/faithfulness-scorer prepare-assets
bun run --cwd services/faithfulness-scorer test:model
```

The work-shard composer, `services/host-probes/src/api/run-work-apis.ts`, wraps a
work command in the APIs its job prepared. Its test starts two fixture wrappers as
real processes, so it needs no model, network or listener, and it reads each
wrapper entry the production list names:

```bash
bun run --cwd services/host-probes check
bun run --cwd services/host-probes test test/run-work-apis.test.ts
```

The second command is for debugging; CI runs the package's whole suite. A wrapper
the list names is therefore a native-suite input in `frontend/scripts/test-scope.ts`
(`BUN_TEST_INPUTS`), and a change to `.github/actions/prepare-work-apis/` selects
the faithfulness and text-encoder jobs. Nothing local runs the workflow wiring
around the composer; the
[Content refresh](../reference/github-actions.md#content-refresh) section says what
to read on the next scheduled run.

Check the locked Bun cluster implementation, projection, and `assemble-story-day`
contracts:

```bash
bun install --frozen-lockfile --cwd services/top-stories
bun install --frozen-lockfile --cwd services/cluster-stories
bun run --cwd services/cluster-stories check
bun run --cwd services/cluster-stories test
```

For the [native publication retry and retained checks](../architecture/publishing/committing.md),
use a clean, disposable standalone clone with its own `.git`, not a linked
worktree or the normal checkout. Prepare the real model assets, owned services,
frontend and site checker as in the
[Digest Publisher runtime](../../.github/actions/digest-publisher-runtime/action.yml).
Set `PUBLISHER_ORACLE_CHECKOUT` to that clone's absolute root and run from it:

```bash
bun test --cwd services/digest-publisher ./test-owned/publisher-race.oracle.ts
```

The cases build a real site against bounded local origins. Retained check-only
uses synthetic Actions metadata and a real ZIP; it does not call GitHub.
The scheduled operation case uses saved Actions metadata and ZIP bytes,
the real corpus and Publisher listeners, the confirmed site rebuild and
bundle gate, and the review command. Run it and retained check-only with
Python absent from `PATH` to check the native operation chain. Neither case
dispatches a workflow or contacts the production Git origin.
The test and CI job allowances do not change the production publication deadline.

The independent Digest oracle runs the native Plan seal, Work and Record from
serialized inputs and replays the platform metadata without contacting it:

```bash
bun test --cwd services/digest-publisher ./test/independent-digest-stages.test.ts
```

Changes to the Digest workflows or their shared handoff actions select the
native and Publisher gates. Changes to Work's workflow or shared shard
runner also select the scorer gate.

For the nonempty Publisher check, point `INDEPENDENT_DIGEST_ORACLE_CHECKOUT`
at a separate clean checkout with the same prepared story and site runtime.
Run the same test from the source checkout. The oracle checks the manifest
and census in the retained candidate, and the refusal of a different Plan,
against a disposable Git origin.

With the [Council runtime](../../.github/actions/council-runtime/action.yml)
installed, run `bun run --cwd services/llama-serving test` for the shared
asset and native child checks. The child ownership cases require Linux.
`bun run --cwd tools/council-caller test:owned` also takes a small
native draw through preparation and replay of saved judge responses.
`bun run --cwd services/content-similarity-judge test:owned` checks the real
leased draw route, input refusal, foreign-listener rejection and verified
cluster-before-encoder cleanup. Both use the same prepared native artifacts;
ordinary similarity tests do not start a model.

Tests that need several listener ports at once reserve them together
(`tools/council-caller/test/reserve-loopback-ports.ts`): a port released before
the next is chosen can come back as the same number, and two listeners cannot
share one. A reserved port is still released before the code binds it; only code
that binds port 0 and reports the port it got removes that last window. A
listener the code only talks to, such as the model origin, stays open for the
whole test instead of being released to read its number.

These are transport, native execution and receipt checks. They do not dispatch
publication or compare model quality.

## Design rationale

### Versions are minimums

Manifests, workflows and service settings state the oldest release they accept,
such as `>=1.5.0`, so a newer release needs no change here. A `>=` range also
lets a lockfile refresh take a new major release; CI is the check. The lockfiles
decide the library releases an install runs. Bun and uv have no lockfile, so a
new release reaches a scheduled run before CI has tested it. For vectors,
[the standing reading](../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md)
is the check, not an exact version. Model revisions and file hashes stay exact:
they name which bytes to load.

### Internal packages are linked, not copied

Bun 1.4 and later install a `file:` folder dependency as a hard-linked copy, and
1.3 symlinked it to the source. A copy gives each consumer its own instance of
the sibling's modules, so `instanceof` fails across packages and a source-path
import no longer meets the package import. `link:` installs one symlink to the
folder and keeps one instance. Rejected: `--backend=symlink`, which also
symlinks registry packages and breaks their resolution, and the isolated linker,
which still copies folders.

### One real site build

The existing reader journey checks a real dated payload after the site builds.
The full canary, console, offline and model-search browser coverage stays
available on demand; those regressions are no longer covered automatically.
Neither rehearse a second build with model assets removed nor re-read the
whole archive in routine CI. Publication workflows still validate the days
they write. Inspect old days by name when changing how they are read.

### Model-free Linux verification

The evaluator and its workflow caller have no automatic Linux CI gate. Their
complete recorded-boundary suites remain explicit native verification, separate
from real-model manual scoring. This gives up an automatic regression verdict
for evaluator process and ASGI behavior; the backend suite is not evidence for
those service paths. Useful contract, API, scoring and process tests remain
runnable with their existing dependencies and resource preparation.

### Bounded state CSV integrity check

The check reads a bounded commit range rather than scanning the tracked tree,
whose size grows with the repository. The existing CI `scope` job runs
`frontend/scripts/state-csv-guard.ts` before test selection, on every change.
Its failure is not caught by the selector's full-test fallback. No extra job,
dependency or stored inventory is needed.

For a supplied `BASE` and `HEAD`, the check resolves both commits and their
merge base, then reads only changed non-deleted paths in that range. It rejects
additions, modifications and rename-ins matching lowercase `state/` and `.csv`
at any depth. Deletes and rename-outs pass. Matching remains case-sensitive;
unchanged files are not checked. Invalid supplied commits, a supplied base
without a head, or commits without a common ancestor fail the check.

A manual dispatch has no base, even though CI supplies the current head.
A branch-creation push has Git's all-zero base. These events, and a local run
with neither endpoint, print a notice that no range check ran and no whole-tree
integrity certification was made. This is the accepted cost: the check prevents
prohibited changes in a supplied range; it does not certify existing state
files or a manual run without a range.

To check one committed change locally, from the repository root:

```powershell
$env:BASE = "origin/main"
$env:HEAD = "HEAD"
node frontend/scripts/state-csv-guard.ts
```

The CLI tests generate temporary Git repositories and check actual process
exits, including refusals and no-range notices. The two Python checks in
`backend/tests/contracts/test_no_csv_ledger_is_left.py` retain registry
grain/suffix and no-union-merge coverage. This section stays on the gate page
because it defines what the CI gate certifies, not a second test policy.

### Workflow-file lint

The `lint-workflows` job runs actionlint over every file in `.github/workflows/`
when a workflow or action file changes, and is skipped otherwise
([how it is selected](../reference/test-selection.md)). A finding fails the job.

**What it certifies.** That GitHub can parse each workflow file: its structure,
its expressions, and the contexts and functions they use. GitHub refuses a file
that fails this - for example a status function such as `cancelled()` in a step
`env` value, where only `if:` allows it - and a refused file starts no scheduled
or manual run. No other job or test checks that a workflow file parses, so without
this job CI stays green on a file GitHub will not run. It does not check what a
script in a `run:` body does, or what a workflow does when it runs.

**Beneficiary and cost.** The beneficiary is catching an unparseable workflow
file on the pull request instead of after the merge. Only a change that touches
a workflow or action file pays: one more job, about 2.4 MB downloaded and about
10 seconds (an estimate), on its own runner beside `gates` and `site`, which
every such change already runs. It adds a runner, not wall-clock time. The
binary is third-party code fetched at run time.

**The latest release, not a pin.** Each run downloads the latest release, with
no version, hash or lock file. The rules the lint checks are GitHub's, and they
gain contexts, functions and action inputs over time, so a fixed build goes
stale and starts rejecting syntax GitHub accepts; keeping a pin current is a
chore nobody sees until a run fails. The cost is that a new release can report a
finding the last one did not. The job prints the version it ran, and a finding
names its file and line. The job reads only `.github` and writes nothing. Only
its download step holds the read-only token; the binary runs in a later step
without it, so a bad release can change this job's verdict and nothing else.

**A failed download is a warning.** If the release cannot be downloaded - the
host is unavailable, the request is rate limited, or the release no longer has
the expected archive - the job writes a warning annotation on the run and
passes. The lint guards workflow files, and its only outside dependency is a
third party's release, so failing there would block every pull request that
touches a workflow or action file for a reason unrelated to the change. The
price is that while the release cannot be fetched, a broken file can merge
unlinted. Only the download is excused: an archive that will not unpack, a
binary that will not run and every finding fail the job.

**No shell or Python checking.** The job passes `-shellcheck= -pyflakes=`, which
turns off the checkers actionlint would otherwise run over each `run:` body. The
gate answers one question, whether GitHub can parse the file. A style finding in
a script is advice and does not stop GitHub parsing it, and a stricter release
of a checker could fail files nobody changed. The price is the one in
[Inline shell is not linted](../reference/ci-dispatch-inputs.md#inline-shell-is-not-linted):
a mistake inside a `run:` body is found only when the step runs.

Run the same check before you push a workflow or action edit, because a file
GitHub cannot parse starts no run to report the fault. Put an actionlint build
for your platform on `PATH` (the release address is the
`ACTIONLINT_RELEASE_REPOSITORY` value in `.github/workflows/ci.yml`) and run this
from the repository root. It exits 0 when every file is clean and 1 when it
reports a finding:

```powershell
actionlint -no-color -shellcheck= -pyflakes=
```

## Direct backend checks

**CI is authoritative and it is faster than your machine by between six
and fifteen times.** The `gates` job finishes the whole backend suite in about
90 seconds on a clean runner; the same suite on a developer box shared with
other agents has measured 8 to 45 minutes. It also runs on Linux, on the merge
candidate, alone on a machine - three things a local run cannot reproduce.

So the default before pushing is the three checks that fail fast and cannot be
delegated, because they tell you the branch is wrong before CI has finished
installing:

```powershell
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\python.exe -m pytest -n 0 backend/tests/test_<the module you changed>.py
```

Then push and read CI. A focused run uses one process to avoid starting every
worker for a small selection. The full-suite defaults are unchanged.
When the change reaches further than one module, the third line can use a mark
selector: `-m contract`, `-m visual`, `-m workflow` or `-m "not slow"`, priced
[below](#run-only-the-tests-a-change-can-break).

Loopback transport tests count native responses at construction, before header
parsing. The standard client closes a response when its headers fail; observing
only successful `getresponse()` returns misses those owned resources.

**Read the jobs, not the run's conclusion.** The `scope` job selects whether
`gates` and `site` run, so a commit that
touched no matching path produces a run marked success with most of them
skipped. That is correct for the commit and worthless as a statement about the
branch: a suite can be fatally broken while every run on `main` reads green,
because every commit in between only touched data. Before trusting any baseline,
list what actually ran.

```powershell
gh run view <run-id> --json jobs --jq '.jobs[]|"\(.name) = \(.status)/\(.conclusion)"'
```

A `skipped` is not a pass. When you need one, push a branch that touches the
path which selects it.

**Run the full local suite when you cannot push, or when you are about to merge
and want the answer now.** The commands are below, and none of them is the
default: blocking on a 25-minute local suite before every push, for a change CI
clears in 90 seconds, costs far more than it finds.

One exception where local is still the only place to run it. A published-site
change needs the browser smoke in `CLAUDE.md` section 11, which is a real
browser on your machine.

### Run a new test against the base commit

A row's new test has to fail on the base commit before its pass on the branch
means anything ([execute-a-plan.md](execute-a-plan.md)). Run it in a copy of
that commit outside this checkout, never by stashing or resetting the checkout
(`CLAUDE.md` section 7). Copy in every test file the change touched, and remove
the copy afterwards:

```powershell
$python = (Resolve-Path .\.venv\Scripts\python.exe).Path
$copy = New-Item -ItemType Directory -Path (Join-Path (Get-Item $env:TEMP).FullName 'base-commit')
git archive --format=tar <base-commit> backend config tests pyproject.toml | tar -x -C $copy
Copy-Item backend\tests\<folder>\test_<changed>.py (Join-Path $copy 'backend\tests\<folder>')
Push-Location $copy; & $python -m pytest -n 0 backend/tests/<folder>/test_<changed>.py; Pop-Location
Remove-Item -Recurse -Force $copy
```

**Keep `pyproject.toml` in the copy.** Its `pythonpath = ["backend"]` is what
makes pytest import the copy's code. Without it pytest takes a folder above the
copy as its root and imports this checkout's code through the editable install,
so the new test passes on "the base commit" while it ran the branch. Measured
2026-10-05: one new test failed with the file in the copy and passed without it.
The tell is a `rootdir:` line in the output naming a folder outside the copy;
the copy's own `-q` hides that line when its settings were read.

**In a copy of an older commit, one test module that cannot load stops the
whole pytest run at collection:** add `--continue-on-collection-errors` so the
cases that load still run, and name the module that did not load when you
report the run (2026-10-08).

**A canary build in the copy needs more of the tree.** Add `frontend`,
`services`, `packages` and the root `.gitignore` to the archive, run `git init`
and commit the copy, then run
`bun install --frozen-lockfile --cwd services\gardener`,
`bun install --frozen-lockfile --cwd services\pages-publication` and
`bun install --frozen-lockfile --cwd services\live-telemetry` in it, because
they pack the fixture ledgers and file its run records. Point
`frontend\node_modules` at an installed one with a directory junction
(`New-Item -ItemType Junction`); remove the junction with `cmd /c rmdir` before
the copy, so the removal never reaches the folder it points at. The site build
fingerprints its inputs through git: with no `.gitignore` its own output counts
as an input, and it ends with "Build inputs changed during compilation". Run
`build_canary_day.py` from the copy's root, under `run-listener-task.ts` and with
`PYTHONPATH` set to the copy's
`backend`, and `build-canary.mjs` from its `frontend` with `IDHAZH_PYTHON` set
to an installed interpreter, so the copy's code is what packs. Name the copy by
the long form of `TEMP`, as the block above does. Where `TEMP` is a short 8.3
name, with a `~1` in it, the canary's telemetry step compares that spelling
with the long one Python resolves for the repository root, and stops with
`ValueError: ... is not in the subpath of ...` (2026-10-07, Windows, Python
3.14.2). Compare entries and names, not bytes, and leave out the one clock: the
name of each raw file the canary writes after packing holds the time of its
write, so it differs between any two builds of one commit.

## Set up the backend environment

Python 3.12 or newer. CI installs 3.12.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -c "import sys; print(sys.version)"
.\.venv\Scripts\python.exe -m ensurepip --upgrade
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
```

**Read that second line before you install.** `python -m venv` takes whatever
`python` resolves to, which is often not the one you meant. `pyproject.toml`
declares `requires-python = ">=3.12"`, so pip refuses an older interpreter. It
sets no ceiling: an install on a newer interpreter that cannot resolve a
compiled dependency fails and names that package.
[../reference/agent-notes/shell-and-tools.md](../reference/agent-notes/shell-and-tools.md#the-python-environment)
says how to choose the interpreter.

**`uv pip install` does not work here.** It fails with a `HandshakeFailure`
against `files.pythonhosted.org`. `ensurepip` then `pip`
is the path that works. If `uv` starts working, nothing in the repo depends on
which installer produced the environment.

One extra is declared: `dev` installs `ruff`, `mypy`, `pytest` and backend test
dependencies. The faithfulness CI job prepares and verifies model assets through
`services/faithfulness-scorer/scripts/prepare-assets.ts` in Bun without extra
Python packages, then checks both the native TypeScript evaluator and the digest
worker's local Python client.

## Running the gates when the machine is shared

Several agents work in their own worktrees on one box, and each starts its own
gate the moment it is ready. Nothing coordinates them, so the gates fight over
the same cores - and the loser looks like a broken branch rather than a busy
machine. Wrap the three gates measured as CPU-bound so at most five of them run
at once across every worktree:

```powershell
python backend/utilities/gate_lock.py -- python -m pytest
python backend/utilities/gate_lock.py -- npm run build
python backend/utilities/gate_lock.py -- npm run test:browser
```

`--seats N` sets how many may run at once; the default is 5. One seat made every
agent on the box queue behind every other, and that wait cost more than the
contention it prevented. Each seat is its own lock file; seat 1 keeps the name
`yen-idhazh-gate.lock`, so a branch that predates seats still contends on it.

`ruff`, `mypy`, `svelte-check` and `bundle-gate` stay unwrapped:
serialising a gate that finishes in seconds only adds waiting. The tool reads no
configuration and imports nothing from `idhazh`, so any supported Python runs it
from a fresh clone. **CI never takes it** - a runner is one job alone on its own
machine (Guardrail #2), so nothing about a CI run moves. A caller that has to wait
prints who holds each seat, from which worktree, running what, and for how long,
every 30 seconds. And it cannot fail your gate: a lock whose holder died is
reclaimed, and a caller that waits out `--timeout` runs the gate unlocked rather
than returning an error. What the lock does not save you from is in
[../reference/agent-notes/gates-and-builds.md](../reference/agent-notes/gates-and-builds.md#two-heavy-gates-on-one-box).

**Never buy a pass with a raised timeout, an added retry or a relaxed
assertion.** A suite that times out while siblings hold the cores has measured
the box, not the branch. Take the lock, or re-run it alone. Widening the bar
hides the contention and the false red returns at the next fan-out.

### The backend suite can use every core the box has

`-n auto` shards the suite across the machine's processors. It is already the
default in `pyproject.toml`, locally and in CI. Use `-n 0` for a focused or
debugging run. Disabling the plugin alone does not remove `-n auto` from the
configured arguments.

```powershell
python backend/utilities/gate_lock.py -- python -m pytest -n auto
```

Tests that bind a port use an ephemeral one. Generated inputs stay outside
tracked roots; a completed run leaves `git status --porcelain` empty.

### Run only the tests a change can break

Four marks are declared in `pyproject.toml`. Each is a module-level
`pytestmark`, so a module that gets renamed or moved keeps its mark and no list
anywhere has to be repointed.

| Selector | What it holds |
| --- | --- |
| `-m contract` | The persisted shapes: the models and their fixtures, the two config contracts, the append-only ledgers, the committed digest tree, and the frontend binding tests listed in the [contract guide](../architecture/contracts/schemas.md#what-holds-the-copy-in-step) |
| `-m visual` | The picture's gate and ladder, its validator, the compiler that turns a plan into published marks, and the planted attacks aimed at the picture |
| `-m workflow` | Standalone programs and application behavior used by automation, plus local action integration |
| `-m slow` | Every module whose average test runs over a second |
| `-m "not slow"` | Everything else, which is most of the tests |
| nothing | The whole suite, which is what CI runs |

**`-n 0` is faster for a small subset**, because the worker pool costs
several seconds to start and that is most of what a small run pays. Time every
run through `gate_lock.py --seats 1`, so no sibling gate can land inside a timing.

**Read the ratio rather than the seconds.** The whole-suite spread is 45.9 s on
a 155.4 s mean - 30 percent of itself, and that is the shared box rather than
the suite. A contract change runs in about a seventh of the time the whole suite
takes, and the worst pairing measured - the slowest subset run against the
fastest whole-suite run - is still six times. The two selectors that save least
say why by themselves: `-m workflow` picks the slowest file in the repository,
and `-m slow` picks the slow modules on purpose.

**Re-check `slow` from a real run rather than guessing.** Generate a report
explicitly with `python -m pytest --junitxml=backend/var/pytest-junit.xml`,
then run `python -m utilities.slow_mark_audit var/pytest-junit.xml` from
`backend/`. Routine CI does not upload a JUnit report.
It reads the threshold from `config/test-marks.json`, averages each module's
test times from the XML, and prints every module where the measured average
disagrees with whether it carries `pytest.mark.slow` - both directions, each
with its average. Add or remove the mark to match, and update
`UNMARKED_MODULES` in `backend/tests/test_marks.py` for any module that lost
its only mark. Compare timings from the same environment; subprocess-heavy
tests run much slower on shared developer machines than on a runner.

**CI runs the full Python suite.** A mark is a shortcut for the person
writing the change, never the thing that decides what a merge is checked
against - so a test marked wrong costs a re-run rather than a missed regression.

Two things stop a mark going quietly wrong. `--strict-markers` is in `addopts`,
so a name that is not one of the four is a collection error naming the file
instead of a warning nobody reads. And `backend/tests/test_marks.py` collects
the suite whole, once per mark and once for the complement, then fails naming
any module that no mark selects and that its own `UNMARKED_MODULES` set does not
name - so a new test module has to be classified before it can merge.

**Some modules carry no mark on purpose.** A developer working in one of
those areas already has something shorter to run than the whole suite: that
module.

**Do not size a gate from one run on your own machine.** On a box several agents
share, the same suite spans a factor of three depending on who else is working,
and `-n auto` can read slower than serial because two performance cores shared
six ways have nothing to hand a second worker. The figure that decides anything
is the runner's, and it is in
[../reference/pipeline-cost.md](../reference/pipeline-cost.md).

**A test may not walk a collection a run appends to**, because its cost then
grows with every published day rather than with the code it checks (Guardrail #12 and
`CLAUDE.md` section 12). That covers the committed days, the telemetry and state
shards, the search index, the corpus, and anything added later. Drive a per-item
rule from the canary day instead; ask a whole-tree question once and assert on
the total. For the search index, `frontend/tests/support/month-shard.ts` builds
a month in memory with the published shape, so a search spec needs no
committed shard. When a producer writes a derived file from committed config,
build a bounded artifact through its producer and read it back; tests must not
rely on a generated file committed to the repository
([CLAUDE.md section 12](../../CLAUDE.md#12-test-coverage-policy)). **This one
is caught by review rather than by a check.** A guard that lists the paths
cannot do it: such a list only ever holds the collections
somebody remembered, and its own upkeep grows with the rest. The
question to ask in review is the rule's own: does a run that changed no code
make this slower.

**Where a data check belongs, and what a removal cites.** Historical reader fixtures, known identity values, wire-format guarantees, and config/consumer bindings are behaviour evidence: a test names a bounded input and the code change that would break its promise. A check of incidental stored content (such as the current published tree or a count that changes as data accumulates) belongs to the code that writes it, or to an operator utility outside pytest. When a check is removed, its pull request names the behaviour test that survives and the broken-code edit that test detects. Which tests own byte and value checks is set out in the [schema page](../architecture/contracts/schemas.md#one-serialization-so-a-round-trip-is-byte-identical).

Compare declared defaults with the consumer's actual fallback declarations,
not separate assertions that each equals the same literal. Declaration agreement
does not prove runtime configurability: that requires changing the setting and
observing the consumer's output.

**A handoff states what each result proves.** Record the exact source commit,
selected inputs and actual result. A passing control before a deliberate fault
and a matching source hash after restoration do not claim a passing rerun
after restoration. Historical collection lists and phase reports support
identity accounting, not a final-source pass; the
[execution contract](execute-a-plan.md#closure) owns that reconciliation.

## The backend gates

Run all three from the repository root. Each must be clean.

```powershell
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m mypy
.\.venv\Scripts\python.exe -m pytest
```

**There is no schema export and no drift gate.** Both went on 2026-09-23 with
the two generated trees they checked. What the frontend copies by hand is held
in step by the tests listed in the
[contract guide](../architecture/contracts/schemas.md#what-holds-the-copy-in-step),
which `pytest` above runs.

**There is no shell linter for workflow commands.** `shellcheck` and the
`shellcheck-py` dev dependency were removed with the last `.sh` file in
`.github/scripts/` on 2026-09-23. That directory now holds only the retained
TypeScript generation experiment; caller support and tests live under
`tools/`. No linter reads a workflow's inline shell, because a
`run:` body is a string inside YAML rather than a file, and the
[workflow-file lint](#workflow-file-lint) leaves its shell checker off. Tests
under `backend/tests/workflows/` cover standalone programs and application
behavior without reading workflow declarations
([../reference/ci-dispatch-inputs.md](../reference/ci-dispatch-inputs.md#inline-shell-is-not-linted)).

**`ruff format` is not a gate.** `ruff format --check .` reports dozens of files
it would rewrite, all of them
pre-existing. That count is deliberately written as a magnitude rather than a
figure: it tracks how much Python the repository holds, so an exact number here
is wrong within days and the fact worth carrying is that the diff is large and
none of it is yours. Running it across the repo produces a large diff that has
nothing to do with your change. Format only the files you author, or leave
formatting alone.

## The frontend gates

Run from `frontend/`.

Prepare the engine's Parquet add-on before tests, once per installed version:

```powershell
npm run setup:duckdb
npm run setup:duckdb -- --check
```

The setup command may download it. Playwright's global setup only checks the
shared home cache and fails with the setup command when the file is absent.
Ledger-route browser specs use `tests/support/door-page.ts`, which re-exports
`tests/support/browser.ts`, to answer the worker from that cached file.
HTTP-cache tests keep their local add-on host instead, because
Playwright routing disables the browser's HTTP cache. CI prepares the same cache
before tests. The source and version rules are in
[the query reader's page](../architecture/publishing/how-the-query-door-answers-a-panel.md#where-the-parquet-reader-comes-from).

```powershell
npm run check
npm run build
npm run bundle-gate
bun run --cwd ../tools/check-publication src/check-built-site.ts --site-tree frontend/build
```

`check` is `svelte-check`. `build` is the strongest of the three: it compiles
every route and prerenders six of them, so one of those six that cannot render
fails the build rather than the page. **The two dated reading routes are not
among the six.** They render in the browser, so a failure to render there
reaches a reader rather than the build. **The build does not answer for every
story.** A reading document carries `ui.shell_seed_items` stories and
the browser fetches the rest, so the build never opens the stories past the
seed. The native named-day gate opens all stories, against the stored shape
the build reads and the served shape a browser fetches. Digest publication
and vector backfill call the same gate before delivering a changed day.
What it checks is in
[what-stops-a-broken-day-being-published.md](../architecture/publishing/what-stops-a-broken-day-being-published.md).

For a historical case, select the affected UTC day explicitly in a
[vector backfill preview](../reference/github-actions.md#vector-backfill).
The native gate does not sweep the archive.

The native built-site gate is the only check that measures the whole site. It
counts every file under `frontend/build/` - the directory the Pages deploy
uploads - and holds the actual completed tree against two configured limits:
over `retention.site_budget_mb` in `config/idhazh.json` it prints a warning and
passes, and past `retention.pages_hard_cap_mb` it fails. It runs after
`npm run build`; an empty tree fails rather than passes.

It reports the measured bytes, file count, item total, top-level directory
totals, alarm point, Pages cap and remaining headroom. It does not forecast
growth from a per-run item count.

The same native gate reads the staged `state/` Parquet files and checks their
footer, format and fields against the declared contracts. Older files may omit
newer nullable fields; current files must match exactly. Planner files use the
existing planner validator. A mismatch or a built site with no registered
Parquet ledger fails.

`bundle-gate` checks first-load library isolation, generated-document payload
isolation, and page and payload weight. No encoder or query engine may land on
the first-load path. No non-home document may carry the `introduced_by_run:`
day-item marker, and no dated document may be generated. Every route and payload
named in `config/idhazh.json` stays under its gzip guardrail.

**A per-route byte ratchet is not another check, and must not be added** - the reasons
are [below](#the-bundle-gate).

**The page guardrail is one-sided, and it bounds the document rather than the
script.** `page_weight.ceilings_bytes` in `config/idhazh.json` gives the largest
`gzip -5` size each named route's prerendered HTML may reach. A page that got
lighter needs no permission, so there is no lower bound. A day page and the home
page weigh what the day published, so a fixed number on either would cap the news
instead of catching a regression - the only way under it is to publish fewer
items, which
[layout.md](../architecture/publishing/layout.md) forbids. The bundle gate
rejects generated dated documents instead of giving them a size ceiling. The
home page may carry its seed. A route the config does not name is reported by
the gate without failing it.

**The comparison unit is `gzip -5`.** Use the same compression level as the gate
when comparing against its limits. A local compressed size is not a guarantee of
the origin's transfer size; distinguish them as described in
[../reference/site-weight.md](../reference/site-weight.md#what-each-measure-counts).

**The payload guardrail bounds a file a browser fetches**, which no page
guardrail can see. `page_weight.payload_ceilings_bytes` maps a build-relative
path to the largest `gzip -5` size it may reach; a key naming a file bounds that
file, and a key ending in `/` bounds every file under it, each on its own. It
exists because a payload that moves out of a document and into a file the browser
fetches leaves every page guardrail behind, while a reader still waits for it. `page_weight.cold_console_load_bytes` bounds the sum
one cold opening of the console asks for - the design rather than the data, so
what it catches is a widened `console.default_window_days` rather than a heavier
shard. The cold-load design allows four serial round trips. There is no browser
round-trip gate in the representative suite.

**A route takes a number only if its weight does not move when a run publishes.**
`/404` qualifies: it moves only when a person edits source.

`/archive/` and the three `/console/` routes take none. They grow whenever the
pipeline appends a day, so **the only way past a firing is to type a bigger
number**, and no panel may be cut to fit one. A gate whose single
outcome is a bigger number catches nothing.

**The same instrument fails the other way too.** Nothing fails when a number
drifts loose above the page it bounds, so a check that cannot tell correct from
far-too-loose is not an instrument, and no value of the constant fixes that. The
readings are in
[../reference/site-weight.md](../reference/site-weight.md#page-and-payload-guardrails).

**What stands in their place checks the cause instead of the symptom.** The one
regression this surface has ever had is a layout inlining a day payload, and that
is a yes-or-no fact about a document rather than a size with a middle value to
threshold.
`frontend/scripts/bundle-gate.mjs` looks for the `introduced_by_run:` day-item
marker in every non-home document and fails on one. It also rejects dated
documents. **It has no size number in it**, so it returns the same verdict
whatever the archive holds.

`page_weight.payload_ceilings_bytes` and `page_weight.cold_console_load_bytes`
all survive, and not by luck. Each is derived from a bounded knob rather than
chosen, so publishing more cannot move one: the band by
`observability.public_*_keep_months`, `telemetry/` by the longest month at the
heaviest day ever run, each published ledger's index directory by the keep
windows of its compaction task, and the cold load by
`console.default_window_days`.

When a route that still has a number goes over, or a payload does, two failures
are worth telling apart:

- **It took on bytes nobody reads.** A day payload inlined by a layout is how
 this last happened to a page, and it cost 313,000 bytes; a column added to a
 shard is how it happens to a payload. Remove them.
- **It genuinely carries more.** Re-derive the number and say in the message what
 the bytes bought. It lives in `config/idhazh.json` alone, because the
 `PageWeightConfig` default is empty, so there is no second copy to move.

**Before adding a key here, ask the one question.** Does this number have to move
when nobody wrote any code, because a run appended more? Yes means the route does
not take a number - find the property it would have stood in for and assert that.
That is Guardrail #12's own test with one noun changed: a month-fetch budget
moves when somebody widens the window and never when we publish.

## The browser suite

CI runs only the reader smoke on the already-built real site. From `frontend/`
after a real `npm run build`, reproduce it with:

```powershell
$env:IDHAZH_TEST_BUILD = 'real'
npm run test:browser -- --project=reader --no-deps tests/reading-page.spec.ts
Remove-Item Env:IDHAZH_TEST_BUILD
```

The full browser suite still runs on demand against the **canary day**, not
the real digest. Its generated ledger rows are independent of the archive.

Prefer `npm run test:changed` locally. In the manual full frontend sequence
below, `test:logic` owns the build-independent group and `test:browser` owns
every other group. Together they retain the full test inventory.

```powershell
bun run --no-install services\host-probes\src\api\run-listener-task.ts -- `
  bun run --no-install services\text-encoder\src\run-search-encoder-task.ts -- -- `
  .\.venv\Scripts\python.exe backend\utilities\build_canary_day.py
cd frontend
npm run test:logic
npm run build:canary
npm run test:browser
```

Install the locked `backend/digest-publication` package before generating a
canary day. Its native code compiles the named charts and validates and writes
the Digest JSON. `build:canary` also packs the fixture ledgers with the
Gardener and files its Pages and Live telemetry run records through their
services, so install the locked `services/gardener`,
`services/pages-publication` and `services/live-telemetry` packages before it.
`build:canary` starts the existing listeners when it has no
prepared day; the
[strict search wrapper](../architecture/text-encoder.md#running-a-command-under-it)
provides item and title vectors. Metadata commands over a prepared fixture do
not run the encoder.

**Read the ratio rather than the seconds**, because a developer box shares its
cores with whatever else is running. The readings are in
[../reference/pipeline-cost.md](../reference/pipeline-cost.md).

`PLAYWRIGHT_WORKERS` defaults to one, and the specs that build the canary day need
it: each builds under the machine listener, which binds one committed port, so a
second build at the same time fails. Raise it only for a selection that leaves
those specs out, and only on an idle box; extra workers compete with sibling
worktrees.

**Delete redundant coverage before parallelising.** The browser set is very
narrow and representative, as required by
[CLAUDE.md section 12](../../CLAUDE.md#12-test-coverage-policy). One explorer
journey covers real ledger loading, a query, its answer, one chart transition
and usable shared layout. Do not restore its former per-region checks or the
chart-to-chart transition matrix.

Keep deterministic rules, evidence semantics, boundary values and generated
payload compatibility below the browser. Existing real reader/render
integration tests cover Judgement evidence; it has no special private site
build or width/theme/state sweep. The ordinary site build checks packaging.
Delete incidental exact-word, DOM, import and pixel assertions rather than
moving them into another exhaustive suite.

Reader, archive and search checks are representative user journeys. Extra
browser cases are reserved for independent runtime mechanisms such as hostile
input, worker transport, request recovery and offline retirement. A case must
prove it reached that boundary. Do not multiply those cases by presentation
combinations or revive removed cases in a nightly job.

Build-independent specs use `playwright.logic.config.ts`, with no preview
server or pre-existing generated artifacts. Build-output gates run after the
ordinary build, not by relabelling artifact readers as logic tests.
The full suite means every case in this deliberately narrowed inventory, not
every historical assertion.

**A component with no call site proves itself here too.** A shared component
lands before the sections that render it, so the build tree-shakes it away and
no page exercises it. Compile it inside the spec instead: `preprocess` with
`vitePreprocess`, then `compile(source, { generate: 'server' })`, write the
module under `frontend/test-results/`, `import` it, and hand `render` from
`svelte/server` the props. Feed that body and the `css.code` from the same
compile to `page.setContent` - the scope hashes match, because both came from
one compile - and the geometry can be measured with `getBoundingClientRect` in a
real browser. One constraint makes it work: the module is written outside the
component's own directory, so a relative import inside it resolves from
`frontend/test-results/` and finds nothing, while a `$lib/...` import still
resolves. Write the component's imports through `$lib` and hand it its data as
props; `frontend/tests/support/server-render.ts` compiles a component with its
children, pointing each child's import at the child's compiled copy. A
build-time constant is missing there too: `Icon.svelte` reads
`__ICON_STROKE_PX__`, which `vite.config.ts` defines from
`iconsConfig().stroke_px`, so a spec that renders it sets that global the same
way first, or `render` throws `ReferenceError`. The
alternative is a route that exists only to host a test, and that route ships to
a reader.

**A skip condition must never read a locator count.** Written as
`test.skip((await panels.count) === 0,...)`, a test turns itself off the
moment the attribute it counts is renamed: nothing matches, the count is zero,
the skip fires, and the suite reports green. Read the skip against a fact the
fixture owns instead - the window the console publishes in an attribute, the
number of days the corpus carries - and then assert the selector matched, with
`await expect(locator, 'why this must exist').toHaveCount(n)`. A count guard on
a selector that matches nothing reports `1 skipped` and exit 0; the same test
with the assertion reports `1 failed` and exit 1, naming the attribute and the
count it expected. A skip is
right only when the environment genuinely varies. It is never right for a
selector this repository controls, and the same mistake had already switched off
an injection canary in `canaries.spec.ts`
([../reference/agent-notes/gates-and-builds.md](../reference/agent-notes/gates-and-builds.md#running-the-gates)).

**The canary day carries every ledger the console reads.** The run manifest,
feed-health rows and score rows are coordinated by `build_canary_day.py`. The
fixture ledger bridge in `services/gardener` validates those rows against the
native ledger declarations and files them through
`packages/ledger-file-writer`. The Pages, Live telemetry and Gardener records
are filed through the services that own their rows (`write-fixture-records.ts`
in `services/pages-publication`, `services/live-telemetry` and
`services/gardener`).
The item-health and machine rows are made by `build:canary` as CSV beside the
state tree, and `build_canary_day.py --file-fixture-rows` gives them to that
bridge, which checks every row's schema and declared key before it writes any
file. The fixture then packs every ledger the Data explorer offers, and feed
health, with the Gardener's compaction
(`services/gardener/src/pack-fixture-ledgers.ts`), each ledger under its own
compaction task turned live, because the console reads only packed days. A pass
that stops with work left or sets a file aside fails the build. The
score rows are shaped rather than picked at random - eight items from 38 to 6100
source words, cut and uncut, across all three confidence bands, and two of them
record no length before the cut, so the console cannot say whether they were
cut. A chart state the fixture does not reach is a chart state this suite cannot
test.

**The preview port derives from the checkout, so two worktrees cannot share one
server.** `playwright.config.ts` hashes its own directory into a port between
20000 and 29999, and the whole config - `baseURL`, the preview command and the
poll URL - follows it. A runner keeps 4173, so nothing about a CI run moved.
`PREVIEW_PORT` still overrides both, and it is what to reach for on the roughly
1 percent of checkout pairs that hash to one number:

```powershell
$env:PREVIEW_PORT = '4181'
```

Run this from `frontend/` to print the number this checkout will use, which is
the same derivation the config runs:

```powershell
node -e "const {createHash}=require('node:crypto');console.log(20000+createHash('sha256').update(process.cwd()).digest().readUInt32BE(0)%10000)"
```

Check these conditions before trusting browser evidence.

- **`frontend/build` is one shared directory.** `npm run build` and
 `npm run build:canary` both write it. If anything rebuilds the real site
 between your `build:canary` and your `test:browser`, the suite runs against
 real published dates and fails for reasons that are not your change. Confirm
 `frontend/build/console/index.html` still carries a canary date before and
 after the run.
- **An occupied preview port is rejected, not adopted.** `reuseExistingServer`
 is false locally and in CI. Stop a server only after proving that it belongs
 to your checkout, or choose another `PREVIEW_PORT`. Never kill every preview
 process on a machine shared with another agent.

- **The canary day has one vertical** (`ai`, 8 items). Any rule that only shows
 up with several topics cannot be tested here. Put that rule in a pure module
 and unit-test it there - `frontend/src/lib/day-shape.ts` exists for exactly
 this reason.

- **Verify the captured viewport, not only the requested size.** An embedded
 browser can retain its own viewport. Read `innerWidth` before a width-specific
 screenshot. If it does not match, use the native Playwright capture runner;
 do not label that image with the requested width. A hidden embedded page can
 also suspend animation-frame waits, so make it visible before relying on them.

### A Data explorer test serves the data it checks

A Data explorer browser test that runs a question serves the ledger it asks
about. It builds that ledger with `frontend/tests/support/ledger-lifecycle.ts`,
which writes the three indexes and real Parquet files through the query engine.
It serves the ledger to the page with `serveBuilt` from
`frontend/tests/support/explorer-answer.ts`, pins its own UTC day with
`openExplorer(page, day)`, and writes out the rows, files and sentences it
expects. Serving a built ledger also switches the page's writers' tier off,
because a built ledger has no writer's files. The archive host stays blocked
unless the test serves it a root it built, with `serveArchiveToPage`. No test
works out its expected answer by running the query door again over the canary
or the committed data. The canary keeps only the
explorer checks that do not depend on what it holds: layout, notices and
browser storage.

`runExplorer` watches the Run button before clicking it, then waits for that
run to finish. A fast refusal can finish before the click returns. Watching
after the click can miss it; checking only the answer can accept an older run.

**Find a test that depends on what the canary holds by moving the canary day.**
Set `DATE` in `backend/utilities/build_canary_day.py` to a later day, run the
specs with `npm run test:changed -- --spec <name>`, which builds the canary
again from the edited file, then set `DATE` back. A test that turns red reads
what the canary holds. The move is a measurement and is never committed.
`test:changed` stops a browser run at its first failure, so to count every red
test, run Playwright on the specs directly against that build. Setting `DATE`
back needs no clean-up by hand: the canary day build deletes every folder it
writes before it writes, so the next build holds nothing from the moved day.

## Wait for the native query and drawing

The console uses native components and d3, not a deferred ECharts engine.
A reserved axis frame can exist before any query answer arrives, so finding an
`svg` alone does not prove that measurements were drawn. Wait for the retained
representative journey's actual answer and readout, not a fixed delay or an old
engine-ready attribute.

Scroll the panel before interacting when it is outside the view. After a key
press or pointer move, assert the resulting readout with Playwright's retrying
expectations. Do not add an interaction, width, theme or panel matrix to replace
retired engine checks. Follow `CLAUDE.md` section 12's representative coverage.

## Smoke-test a published-site change by hand

`CLAUDE.md` section 11 requires an agent to drive the affected pages in a
browser rather than hand the check to a person. Serve the **production build**,
not the dev server:

```powershell
npm run build
npm run preview -- --port 4174 --strictPort --host 127.0.0.1
```

- **Do not hand-start `vite preview --outDir build`.** It serves the wrong tree:
 `--outDir` names a directory `vite preview` does not read, so it serves
 whatever the last build left in `.svelte-kit/output/`, and two different builds
 of one tree then read as identical.
 A hand-started server also bypasses SvelteKit's preview middleware and cannot
 tell a real hydration failure from its own.
 [`gates-and-builds.md`](../reference/agent-notes/gates-and-builds.md) carries
 the measurement. To serve a specific tree, build that tree.
- **The dev server cannot be used for this.** On `vite dev` a `script-src` CSP
 violation blocks SvelteKit's bootstrap, so the page never hydrates and every
 control - the theme toggle, `Show N more` - is dead. It is a Vite artifact
 rather than a regression, and the production build logs zero console errors.
- **`vite preview` serves `index.html` as an SPA fallback**, so a route that
 does not exist returns HTTP 200 with a page full of asset 404s. Preview cannot
 answer "does this URL exist"; the dev server and GitHub Pages both render the
 real 404 page.
- Confirm the page still renders with its data file absent or empty. A page that
 white-screens on missing data is a failure (section 11, step 5). **Hiding the
 file under `build/` is not enough** - `.svelte-kit/output/client/` and
 `static/` hold their own copies, and a service worker can serve a deleted file
 at 200 from cache. All three copies go, on an origin the worker has not
 claimed.

## Dependencies

Any dependency change goes through `npm`. CI runs `npm ci` against
`package-lock.json`.

Committed JavaScript lockfiles use the public npm registry for package
downloads. A machine may use a local mirror during installation, but its
mirror-specific `resolved` URLs must not be committed. When a dependency
change requires a new lockfile, run the package manager with
`--registry=https://registry.npmjs.org/` and review that the lockfile changes
only the intended dependency graph or registry origin.

```powershell
# edit frontend/package.json, then:
npm install
```

**Do not use `bun remove` or `bun add` here.** They re-sort every key in
`package.json`, strip its trailing newline, and write an untracked `bun.lock`
that CI ignores. `bun --cwd=<absolute path> run <script>` is fine for *running*
a script; it is only the dependency commands that are destructive.

Every new dependency names a beneficiary feature and its cost, per `CLAUDE.md`
Guardrail #8.

## What the shared gate lock and the preview port are, measured

Both came out of a run of the gates on a shared machine, and both are
correctness results rather than timings - a port collision count and a race
count, neither of which a faster box would change.

### The preview port derivation

`playwright.config.ts` hashes its own directory into a port between 20000 and
29999. Over the **16 worktree paths registered on this box: 16 distinct ports,
zero collisions.** `yi-g01`, `yi-g02` and `yi-g03` differ by one character and
land 2,276 and 2,869 apart - which is why the derivation hashes rather than
sums. A character sum would have put them adjacent and rebuilt the clustering
the change exists to remove. About 1 percent of checkout pairs still collide by
birthday arithmetic, and `PREVIEW_PORT` is the override for those.

### The lock's own correctness, and two defects it had

The lock's oracle is "K real callers, and no two of them overlap". It failed
once in CI, so it was reproduced with a harness that starts K real callers on
one lock, each writing its own monotonic `(start, end)` pair:

| K | wait | rounds | rounds with two callers holding at once |
| --- | --- | --- | --- |
| 5 | 0.05 s | 20 | 0 |
| 20 | 0.05 s | 50 | **4** |

The 50-round run took 715.92 s. The four overlaps ran 3.0, 12.2, 26.8 and
39.5 ms into holds of 50.6 to 58.6 ms; the 3.0 ms one is the CI signature - two
callers starting 3 ms apart and running the whole hold together. The same 50
rounds surfaced a second defect nobody had filed: **61 callers of 1,000 died
with a traceback and a non-zero exit**, across 36 of the 50 rounds. On Windows a
name whose last handle is closing is "delete pending", and every create on it is
refused with access denied rather than with "it already exists".

Both are fixed. The record is now linked into place with `os.link` rather than
created and then written, and the stale-lock delete runs under a second
exclusive create. A refused create is a lost create, not a crash. `release`
deliberately does not take the second seat: it would cost six file operations on
every hand-over to cover a case that needs a gate still running 7,200 s in -
**6.6x the longest gate ever measured here** - and with twenty callers spinning
it took a hand-over from 0.7 s to about 10 s.

## The bundle gate

`npm run bundle-gate` checks first-load library and document payload isolation,
and holds guarded pages and fetched payloads under the limits in
`config/idhazh.json`.

**It weighs no script, whatever its name suggests.** The encoder check searches
the first-load modules for three names and weighs nothing, and the number checks
weigh prerendered documents and fetched data files, so the bundle gate cannot be
the check on a JavaScript package's size.

The page guardrails are absolute limits somebody priced, so nothing has to
re-record them to merge and a page that got lighter needs no permission. The
library check names a cause a byte count never could. The document sweep rejects
the `introduced_by_run:` marker in every non-home document and forbids dated
documents. Neither rule depends on the size of the published history.

**A per-route byte ratchet is not one of the checks, and must not be added.**
Three reasons, each of which stays true. It defines bad as *different*, which is
a change-detector rather than a priced limit. It cannot separate a real
regression from toolchain noise, because a local build does not reproduce a CI
build to within a few bytes on a route of tens of thousands. And its record is
one file every branch has to rewrite, so every branch serialises behind whichever
merged first, each one re-recording a number its own change never moved.

## The console has no page number

A console route's weight rises whenever the pipeline appends a day, so any number
bounding it has exactly one legal outcome when crossed: raise it. **A gate with
one legal outcome is a notification with a build failure attached.** The console
routes therefore carry no page number, and adding one back reintroduces that.

The regression a number was reaching for has a direct check that needs no number.
`frontend/scripts/bundle-gate.mjs` fails when a non-home document contains the
`introduced_by_run:` day-item marker. It sweeps every prerendered document,
including every console route, and rejects dated documents as well.

**A number that bounds a growing surface drifts loose as readily as it binds**,
and nothing fails when it does - which is the failure mode to look for rather
than the one to assume cannot happen.

**The published-site limit is not ours to choose.** Guardrail #2's 1 GB Pages cap
is GitHub's, and `retention.pages_hard_cap_mb` is bounded `le=1024` in the schema
so a config edit can only ever make it stricter. The former lazy-engine chunk
check has no beneficiary after engine retirement and is removed with it.

**Native console panels request the columns and days their selected span needs.**
Private build-time panels retain their named bounded inputs. **Thinning a plot is wrong**:
sampling points, or dropping the oldest days, is not a byte decision at all - it
changes what the chart is a measurement of, and a scatter that quietly stopped
drawing some of its rows is worse than one that got heavy.

Two rules came out of that work and outlived the numbers that motivated them.
**One mark per article per day, never one per row**: the telemetry holds a row
per item per run, so a re-run writes a second row for an article the first run
published, and the run that read the most of it is the one kept. And **the seed's
cutoff anchors on the newest committed day, never on the build clock** - anchored
on today, a corpus that stopped last month would seed an empty console, which is
precisely when an operator needs it.

## See also

- [ship-a-pr.md](ship-a-pr.md) - the neutral PR lifecycle these commands serve.
- [run-the-pipeline.md](run-the-pipeline.md) - running the producer itself, which these gates do not do.
- [../reference/agent-notes.md](../reference/agent-notes.md) - environment quirks that make a command lie about its result.
- [../reference/test-selection.md](../reference/test-selection.md) - why a pull request runs only some of these, what that gives up, and what was rejected.
- [../reference/ci-environment.md](../reference/ci-environment.md) - what CI downloads once and keeps, and why a gate job is not always as slow as its step list looks.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md#what-holds-the-copy-in-step) - the frontend binding tests and what each holds.
- [../../CLAUDE.md](../../CLAUDE.md) - sections 8, 11, and 12.
