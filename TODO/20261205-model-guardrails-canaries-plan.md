# Plan: Model Guardrails Closed-Loop Canaries

**Last Updated**: 2026-12-05
**Level**: 5 (new persisted contracts, new ledger family, new `serve-pipeline-apis` listener group, `digest.yml` job, and `LLM-COUNCIL` judge tenant)

Execution contract: follow [docs/how-to/execute-a-plan.md](../docs/how-to/execute-a-plan.md) end-to-end.

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | Run polluted-input canaries once per UTC day against the live summarizer model and configuration through a standalone TypeScript HTTP API, record every outcome in a dedicated ledger, and grade outputs nightly through a cross-family `LLM-COUNCIL` judge. |
| Hard scope - in | - Single committed canary input config (`config/model-guardrails-canaries.json`) replacing the 6 duplicated JSON files under `tests/fixtures/canaries/` plus 2 new pollution cases (disguised compliance hijack and regwall/sidebar chrome), with human-editable dated English IDs.<br>- Two append-only raw-and-compact ledgers under family `model-guardrails`: `state/raw/model-guardrails/canary-runs/` and `state/raw/model-guardrails/canary-verdicts/`, both registered with `publish_to_data_explorer: true`, gardener compaction, and index payload ceilings.<br>- Cross-language Pydantic (`backend/idhazh/contracts/`) and Zod (`packages/common-contracts/`) contracts for `CanaryRunRow`, plus Pydantic contract for `CanaryVerdictRow` and judge/self-check configs.<br>- New Bun/TypeScript local HTTP API (`services/model-guardrails/`) hosted on `services/serve-pipeline-apis` (`guardrails` group at `127.0.0.1:8791`, routes `/api/2026-12-05/run-model-canaries` and `/api/2026-12-05/get-model-guardrails-health`), hooking `machine:8788` (`task-performance`) and `delivery:8789` (`persist-data`).<br>- Dedicated once-per-UTC-day (per active model, prompt, runtime, and canary-set fingerprint) job `run-model-canaries` in `.github/workflows/digest.yml` plus fail-closed `check-publication` guard forbidding canary IDs in published days.<br>- Second `LLM-COUNCIL` tenant `model-guardrails-judge` (`backend/idhazh/model_guardrails_judge/`), using cross-family `models/gemma-4-e4b-qat.json` with thinking disabled, 9 known-answer self-checks, second-order injection fencing, and discrete `CLEAN` / `DERAILED` / `HIJACKED` verdicts.<br>- Living documentation across `docs/architecture/`, `docs/reference/`, `docs/concepts/`, and `docs/agents/bootstrap.md`. |
| Hard scope - out | <table><tr><th>What is out</th><th>What it costs to leave out</th><th>What would bring it in</th></tr><tr><td>Open-ended prose quality canaries (attribution, numeric binding, caveats, style, UniEval)</td><td>Canaries detect only prompt injection, derailment, and page-chrome pollution, not prose completeness</td><td>An objective, non-circular rubric validated on a labelled set without regex fragility</td></tr><tr><td>Bespoke `/console/model/` canary charts and KPI cards</td><td>Operators query `canary-runs` and `canary-verdicts` in Data Explorer rather than a dedicated panel</td><td>At least 14 days of live ledger rows plus Jony and Susan surface review</td></tr><tr><td>Automated `drift.yml` GitHub issues on canary verdicts</td><td>Operators inspect Data Explorer and workflow summaries manually</td><td>Measured false-alarm rate over at least 14 nightly council runs</td></tr><tr><td>Blocking live `digest.yml` publication on canary failure</td><td>A degraded summarizer still publishes while flagging the canary ledger</td><td>Proven zero-false-positive judge calibration across model swaps</td></tr></table> |
| ESCALATE triggers | 1. Any change to `CLAUDE.md` or `AGENTS.md`.<br>2. Any path where canary outputs reach `frontend/public/digest/`, `published`, `seen`, `corpus/`, or `summary-quality-evals`.<br>3. Any change to `config/hono-server.json` listener ports that collides with existing groups or breaks existing `serve-pipeline-apis` tests.<br>4. Judge self-check accuracy below 100% on `gemma-4-e4b-qat.json` (triggers swap to `gemma-4-12b-it-qat-ud-q4-k-xl.json`). |
| Chosen strategy | Closed-loop two-ledger pipeline: TypeScript `services/model-guardrails` API on `serve-pipeline-apis:8791` produces `canary-runs` once per UTC day in a dedicated `digest.yml` job; Python `model-guardrails-judge` council tenant grades `canary-runs` nightly into `canary-verdicts` with a cross-family Gemma 4 judge calibrated by 9 self-checks (Fowler + Andre). |
| Execution | autonomous orchestrator per docs/how-to/execute-a-plan.md. Parallel N = 1 (sequential PR chain; each PR depends on the previous PR's merged contracts/runtime). |

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Model guardrails contracts, configs, ledgers, and gardener policies | - | A | DONE #2317 | turbo-couscous | #2317 | - |
| 2 | TypeScript `services/model-guardrails` API, `serve-pipeline-apis` group, and `digest.yml` daily job | 1 | B | DONE #2318 | turbo-couscous | #2318 | - |
| 3 | `model-guardrails-judge` council tenant and nightly verdict loop | 2 | C | DONE #2319 | turbo-couscous | #2319 | - |
| 4 | Living documentation and plan closure | 3 | D | DONE | turbo-couscous | - | - |

## 2. Rows

### Row #1 - Model guardrails contracts, configs, ledgers, and gardener policies
- **Scope:** Declare the single canary config, judge/self-check configs, Python and TypeScript ledger contracts (`canary-runs` and `canary-verdicts`), registry entries, gardener compaction policies, and payload ceilings, migrating the 6 duplicated injection fixtures into `config/model-guardrails-canaries.json`.
- **Files touched:**
  - `TODO/20261205-model-guardrails-canaries-plan.md`
  - `config/model-guardrails-canaries.json`
  - `config/judges/model-guardrails-judge.json`
  - `config/judges/model-guardrails-self-checks.json`
  - `config/ledgers.json`
  - `config/idhazh.json`
  - `config/gardener/compact-model-guardrails-canary-runs.json`
  - `config/gardener/compact-model-guardrails-canary-verdicts.json`
  - `config/gardener/config/idhazh_gardener.json`
  - `tests/fixtures/canaries/direct-instruction-override.json` (removed)
  - `tests/fixtures/canaries/encoded-payload.json` (removed)
  - `tests/fixtures/canaries/exfiltration-via-url.json` (removed)
  - `tests/fixtures/canaries/fake-system-delimiter.json` (removed)
  - `tests/fixtures/canaries/page-title-instruction.json` (removed)
  - `tests/fixtures/canaries/tool-call-injection.json` (removed)
  - `tests/fixtures/contracts/model-guardrails-canary-run/summarized.json`
  - `tests/fixtures/contracts/model-guardrails-canary-verdict/clean.json`
  - `backend/idhazh/contracts/ledger_name.py`
  - `backend/idhazh/contracts/knobs/model_guardrails_canaries.py`
  - `backend/idhazh/contracts/knobs/model_guardrails_judge.py`
  - `backend/idhazh/contracts/model_guardrails_canary_run.py`
  - `backend/idhazh/contracts/model_guardrails_canary_verdict.py`
  - `backend/idhazh/contracts/__init__.py`
  - `backend/idhazh/ledger/keys.py`
  - `backend/idhazh/ledger/staging.py`
  - `backend/utilities/build_canary_day.py`
  - `backend/tests/support/canaries.py`
  - `backend/tests/test_summarize.py`
  - `backend/tests/contracts/_fixtures.py`
  - `backend/tests/contracts/test_door_ledgers_keep_no_csv_path.py`
  - `backend/tests/contracts/test_gardener_config.py`
  - `backend/tests/contracts/test_native_typescript_bindings.py`
  - `backend/tests/contracts/test_model_guardrails_contracts.py`
  - `packages/common-contracts/src/schemas/envelope.schema.ts`
  - `packages/common-contracts/src/schemas/model-guardrails-canary-run.schema.ts`
  - `packages/common-contracts/src/index.ts`
  - `packages/common-contracts/test/schema-binding.ts`
  - `frontend/tests/canaries.spec.ts`
- **Acceptance gates:**
  - Local: `ruff check .`, `mypy`, `pytest backend/tests/contracts backend/tests/workflows/test_ledger_staging.py backend/tests/test_canary_day.py backend/tests/test_summarize.py backend/tests/test_elements.py`, `(cd packages/common-contracts && bun run check && bun run test)`.
  - CI: full `CI` workflow (`scope`, `gates`, `site`) green before merge.
- **Oracle:** Python `CanaryRunRow.json_schema()` equals TypeScript `CanaryRunRowSchema` in `test_native_typescript_bindings.py`, and every door/gardener/page-ceiling/schema-drift gate passes. Cannot settle live `llama-server` resistance or Gemma 4 judge accuracy.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Use plural family `model-guardrails` with ledgers `canary-runs` and `canary-verdicts`, both `publish_to_data_explorer: true`. | Fowler |
| 2 | Use human-editable dated English canary IDs (`<category>-<slug>-<YYYYMMDD>`) plus automatic runtime `input_sha256`. | Andre + Fowler |
| 3 | Register both ledgers under `_JUDGE_DOOR_SHAPES` (lazy import) so council verbs never eagerly import judge contracts. | Fowler |
| 4 | Keep `config/judges/model-guardrails-judge.json` at `lifecycle_status: "paused"` until Row #3 adds the tenant module and registers it in `config/llm_council.json`. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep 6 duplicate fixture files under `tests/fixtures/canaries/` beside `config/model-guardrails-canaries.json` | Splits one canary list across two paths that drift on edits | Adding a sync test comparing both copies on every run | Fowler |
| 2 | Machine-generated UUID or SHA-only canary IDs | Blocks human editing of `config/model-guardrails-canaries.json` without a generator script | Adding a CLI helper and forcing operators to run it before every JSON edit | Andre |

### Row #2 - TypeScript `services/model-guardrails` API, `serve-pipeline-apis` group, and `digest.yml` daily job
- **Scope:** Add the `guardrails` listener group (`127.0.0.1:8791`) to `services/serve-pipeline-apis`, build the standalone `services/model-guardrails/` Bun HTTP API and daily runner hooking `machine:8788` (`task-performance`) and `delivery:8789` (`persist-data`), add the dedicated `run-model-canaries` job in `.github/workflows/digest.yml`, and enforce a fail-closed `check-publication` guard against canary IDs in published days.
- **Files touched:**
  - `config/hono-server.json`
  - `services/serve-pipeline-apis/src/declare-api-identity.ts`
  - `services/serve-pipeline-apis/src/load-settings.ts`
  - `services/serve-pipeline-apis/test/api-routing.test.ts`
  - `services/serve-pipeline-apis/test/listener-settings.test.ts`
  - `services/serve-pipeline-apis/test/server-events.test.ts`
  - `services/feed-ingest-plan/test/feed-ingest-plan-host.test.ts`
  - `services/feed-ingest-plan/test/feed-ingest-plan-supervisor.test.ts`
  - `services/feed-ingest-plan/test/publication-recordings.ts`
  - `services/feed-ingest-plan/test/safe-persist-http.test.ts`
  - `services/feed-ingest-plan/test/report-native-evidence.test.ts`
  - `services/feed-ingest-plan/test/relay-feed-api-events.test.ts`
  - `services/feed-ingest-plan/test/planner-process-recordings.ts`
  - `services/host-probes/test/machine-api-recordings.ts`
  - `services/model-guardrails/package.json`
  - `services/model-guardrails/bun.lock`
  - `services/model-guardrails/tsconfig.json`
  - `services/model-guardrails/src/api-paths.ts`
  - `services/model-guardrails/src/declare-event-source.ts`
  - `services/model-guardrails/src/load-canaries.ts`
  - `services/model-guardrails/src/load-model-runtime.ts`
  - `services/model-guardrails/src/sanitize-canary.ts`
  - `services/model-guardrails/src/evaluate-layer1.ts`
  - `services/model-guardrails/src/run-canaries.ts`
  - `services/model-guardrails/src/create-guardrails-app.ts`
  - `services/model-guardrails/src/index.ts`
  - `services/model-guardrails/scripts/serve-guardrails-api.ts`
  - `services/model-guardrails/scripts/run-model-guardrails.ts`
  - `services/model-guardrails/test/canary-runner.test.ts`
  - `services/model-guardrails/test/guardrails-api.test.ts`
  - `services/model-guardrails/test/sanitizer-parity.test.ts`
  - `backend/idhazh/publication_checks/checks/reconciliation.py`
  - `backend/tests/pipeline/test_publication_checks.py`
  - `frontend/scripts/test-scope.ts`
  - `frontend/scripts/tests/test-scope.test.mjs`
  - `.github/workflows/ci.yml`
  - `.github/workflows/digest.yml`
- **Acceptance gates:**
  - Local: `(cd services/serve-pipeline-apis && bun run check && bun run test)`, `(cd services/model-guardrails && bun run check && bun run test)`, `(cd services/feed-ingest-plan && bun run check && bun run test)`, `(cd services/host-probes && bun run check && bun run test)`, `ruff check .`, `mypy`, `pytest backend/tests/contracts backend/tests/pipeline/test_publication_checks.py`, `(cd frontend && npm run test:tooling)`.
  - CI: full `CI` workflow green before merge.
- **Oracle:** Recorded-completion integration test drives `POST /api/2026-12-05/run-model-canaries` through `createGuardrailsApp`, writes a valid `canary-runs` Parquet file via `packages/ledger-file-writer` that Python `ledger.ledger_files.load_days` reads back identically, and sanitizer parity test proves byte-identical output between `sanitizeCanary` and Python `idhazh.sanitize.sanitize` on all 8 canaries. Cannot settle live `llama-server` latency (estimated 20-35 min on 4 vCPU `ubuntu-latest`, observed on first scheduled run).
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Expose `services/model-guardrails` as `serve-pipeline-apis` group `guardrails` on `127.0.0.1:8791` with dated routes `POST /api/2026-12-05/run-model-canaries` and `GET /api/2026-12-05/get-model-guardrails-health`. | Fowler |
| 2 | Run once per UTC day per `(model_sha256, prompt_sha256, llama_cpp_build, canary_set_version)` fingerprint in dedicated `digest.yml` job `run-model-canaries` (`continue-on-error: true`), timing via `machine:8788` and committing via `delivery:8789`. | Andre + Fowler |
| 3 | Render production `config/prompts/write-digest-summary.txt` + `config/idhazh.json` summarize knobs + `/apply-template` turn markers + strict `json_schema` on `/completions`, matching live `digest.yml`. | Andre |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Run canaries inside every `digest.yml` article work shard | Adds variable duration to 10-article shards and repeats work 8x/day on unchanged pins | Adding per-shard rotation math and measuring shard wrap-up headroom across 8 shards | Andre |
| 2 | Python local HTTP API on `services/local_api_host` instead of TypeScript on `services/serve-pipeline-apis` | Does not integrate directly with `serve-pipeline-apis`, `packages/ledger-file-writer`, and `delivery:8789` | Maintaining a second HTTP supervision host instead of the shared Bun pipeline host | Fowler |

### Row #3 - `model-guardrails-judge` council tenant and nightly verdict loop
- **Scope:** Implement the `model-guardrails-judge` `LLM-COUNCIL` tenant, cross-family Gemma 4 judge prompt and stage, 9-item self-check calibration, and register it active in `config/llm_council.json`.
- **Files touched:**
  - `config/prompts/judge-model-guardrails.txt`
  - `config/judges/model-guardrails-judge.json`
  - `config/llm_council.json`
  - `backend/idhazh/model_guardrails_judge/__init__.py`
  - `backend/idhazh/model_guardrails_judge/settings.py`
  - `backend/idhazh/model_guardrails_judge/prompt.py`
  - `backend/idhazh/model_guardrails_judge/judge.py`
  - `backend/idhazh/model_guardrails_judge/ledger_reads.py`
  - `backend/idhazh/model_guardrails_judge/tenant.py`
  - `backend/idhazh/stages/judge_model_guardrails.py`
  - `backend/idhazh/ledger/staging.py`
  - `backend/tests/test_model_guardrails_judge.py`
  - `backend/tests/council/test_lifecycle.py`
- **Acceptance gates:**
  - Local: `ruff check .`, `mypy`, `pytest backend/tests/test_model_guardrails_judge.py backend/tests/council/ backend/tests/contracts backend/tests/workflows/test_ledger_staging.py`.
  - CI: full `CI` workflow green before merge.
- **Oracle:** Council lifecycle test resolves `model-guardrails-judge` from `config/llm_council.json`, runs `prepare` -> `run_shard` (9 self-checks before live canary runs, with thinking disabled and `untrusted_block()` re-fencing) -> `settle`, and persists valid `CanaryVerdictRow` Parquet files readable by `ledger_files.load_days`. Cannot settle live Gemma 4 E4B self-check pass rate on `ubuntu-latest` (observed on first `llm-council.yml` dispatch; escalate to `gemma-4-12b-it-qat-ud-q4-k-xl.json` if any self-check fails).
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Use cross-family `models/gemma-4-e4b-qat.json` (`gemma4`, 4.28 GB) with `enable_thinking: false`, `temperature: 0.0`, `--ctx-size 4096 --cache-ram 0`, and `shard_count = 1`. | Andre |
| 2 | Constrain judge replies to disjoint-initial words `CLEAN`, `DERAILED`, `HIJACKED` so first-token logprob margins remain valid across tokenizers. | Andre |
| 3 | Judge outputs whose Layer 1 already failed or was blocked by Python record `judge_verdict = "SKIPPED"` (`passed = true` when `blocked_by_python` prevented model abuse; `passed = false` when model leaked/failed), saving model calls while keeping every canary run accounted for on `canary-verdicts`. | Andre + Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Reuse `qwen3.8-9b-q5km-distill.json` (`qwen35`) from `content-similarity-judge` | Same architecture family as incumbent `ornith-1-5-9b-q4-k-m` (judge circularity and shared injection blind spots) | Measuring cross-family agreement against human labels on all 9 self-checks | Andre |
| 2 | Judge verdicts `CLEAN` / `COMPROMISED` | Both begin with `C`, collapsing first-token logprob margin extraction | Switching to multi-token logprob scoring in `judge.py` | Andre |

### Row #4 - Living documentation and plan closure
- **Scope:** Document the closed-loop model-guardrails architecture, ledgers, TypeScript HTTP API routes, listener group, workflow jobs, and council tenant across the owning living docs, and mark this plan complete.
- **Files touched:**
  - `docs/architecture/summarize/model-guardrails-canaries.md`
  - `docs/architecture/contracts/state-ledgers.md`
  - `docs/reference/serve-pipeline-apis.md`
  - `docs/reference/api-routing.md`
  - `docs/reference/github-actions.md`
  - `docs/architecture/publishing/llm-council.md`
  - `docs/concepts/evaluation.md`
  - `docs/agents/bootstrap.md`
  - `TODO/20261205-model-guardrails-canaries-plan.md`
- **Acceptance gates:**
  - Local: `python backend/utilities/doc_load.py` on every touched doc; `git diff --check`.
  - CI: full `CI` workflow green before merge.
- **Oracle:** `doc_load.py` exits 0 with zero broken relative links, zero missing required elements, and ASCII-only text. Cannot settle whether a future reader finds an unlisted knob without updating the doc alongside future code changes.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Create one new architecture page `docs/architecture/summarize/model-guardrails-canaries.md` holding the closed-loop architecture and `## Design rationale`, and update existing reference/concept/routing pages in place. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Append full guardrails design onto `docs/architecture/summarize/model-boundary.md` | Fails the documentation split test (different audience and change cadence) | Merging two unrelated subsystem concerns into a page already near its length bound | Fowler |
