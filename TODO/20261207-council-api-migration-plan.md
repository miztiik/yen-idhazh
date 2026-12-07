# Plan: Finish the Council API migration

**Last Updated**: 2026-12-07

**Level**: 3 (move live workflow callers across the Machine and native runtime boundaries without changing their contracts).

## 0. Operating contract

Table A - Operating contract

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Run 97 (Actions run `47850196029`) completed all eight planned Similarity shards but landed no verdicts: the original bounds fingerprint had a valid unit ID and the timing row's `host_unit_id` was null, so collection refused delivery. |
| A2 | Hard scope - in | - Fix the missing fingerprint link so the existing collector can publish.<br>- Move model setup to the TypeScript caller and delete the old Council-only Python runner, commands and judge implementations.<br>- Confirm fresh verdicts on `main` after both PRs land. |
| A3 | Hard scope - out | Table B. |
| A4 | ESCALATE triggers | 1. A change to an existing receipt, persisted schema, integrity rule, model pin, model setting, deadline, or publication rule becomes necessary.<br>2. The stock Linux runner cannot prove sole listener ownership and parent-bound cleanup, or verified asset setup does not fit the unchanged job budget. Price the alternatives in Table G before proceeding.<br>3. A deletion would break a caller outside Council, or a concrete remaining use cannot be met by the existing TypeScript path. Name the caller, the missing behavior and the cost to move it before changing scope. |
| A5 | Chosen strategy | Fowler owns the migration: fix publication in PR 1. In PR 2, switch the live model owner, then delete the old Council-only code in a separate commit. No new API or ledger; PR 2 can be reverted without undoing PR 1. |
| A6 | Execution | Autonomous orchestrator per [docs/how-to/execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 1: both PRs edit the live workflow and PR 2 uses the verified recorder from PR 1. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge except for an explicit row prerequisite; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

Table B - Scope boundaries

| Id | What is out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Changes to the shared model action, other workflows or independent operator tools | Digest and other callers still use Python for their own work. The shared action's Council-only mode is not called after PR 2. | A separately scoped migration of the named callers or removal of the unused action input. |
| B2 | Receipt migration, relaxed collector admission, and replay of old attempts | Failed attempts remain failed. Proof must come from new, admitted evidence. | A separate historical recovery requirement; it cannot count as proof of the new path. |
| B3 | Model tuning, new llama-server wrapper API, and scoring changes | The existing settings and scoring behavior remain the baseline. | A separate runtime or quality decision with evidence that parity cannot meet the requirement. |

## 1. Status Reckoner

Table C - Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Restore Council publishing with verified bounds timing | - | A | DONE | special-eureka | - | - |
| 2 | Cut over the model runner and retire Council-only Python | 1 | B | PENDING | - | - | - |

## 2. Rows

### Row #1 - Restore Council publishing with verified bounds timing

- **Scope:** Move the bounds and draw config reads to the Council TypeScript caller and retain the original timing and fingerprint as an admissible pair, without editing the collector.
- **Files touched:**
  - `.github/workflows/llm-council.yml` (`job_bounds` and `draw`)
  - `tools/council-caller/src/read-council-job-inputs.ts` (new: workflow config commands and output)
  - `tools/council-caller/src/read-council-runtime-pin.ts` (new: validated pin shared with PR 2)
  - `tools/council-caller/src/run-council-machine-task.ts` (reuse the capture scope)
  - `tools/council-caller/src/record-council-judge-task.ts`
  - `tools/council-caller/src/record-council-task.ts` (new: common verified recording)
  - `tools/council-caller/src/check-council-runtime.ts`
  - `tools/council-caller/test/read-council-job-inputs.test.ts` (new)
  - `tools/council-caller/test/council-machine-task.test.ts`
  - `docs/architecture/publishing/llm-council.md`
  - `TODO/20261207-council-api-migration-plan.md`
- **Acceptance gates:**
  - Local: use `npm --prefix frontend run test:changed -- --list` to select scope, then `git diff --check`, `bun run --cwd tools/council-caller check`, and `bun run --cwd tools/council-caller test ./test/read-council-job-inputs.test.ts ./test/council-machine-task.test.ts`. Exercise the Machine integration case on Linux. In an isolated copy of the base, check that the Python bounds path produces the admission failure rather than merely lacking the new CLI.
  - CI: require the merge candidate's `CI / scope`, `CI / council-runtime` (sparse startup without optional machine setup), and `CI / gates` (including the locked TypeScript and Python suites), plus any other required checks. No live publish in the merge gate.
- **Oracle:** Use real capture, the job-owned Machine listener with checked-in settings, and the production TypeScript bounds command. Put its bundle in the exact `boundsBundle(selection)` download slot for an active selection. Run `admitCouncilArtifacts` and `councilMachineAdmission.beforeSettlement`; require admission of both original Parquet files and equality of the timing link with the opening's verified envelope unit ID. Change only the link in a separate case by filing an otherwise valid null-linked row through the real Task Performance API; the same collector must refuse it. This proves the broken handoff, not a hosted push.
- **Decisions:**

Table D - PR 1 decisions

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | Remove the Python setup and install steps in the two jobs. Preserve both `job_bounds` outputs (`planning_timeout_minutes`, `collection_timeout_minutes` from `config/llm_council_job_timeouts.json`), the draw's `shard_timeout_minutes` from `config/llm_council.json`, and all `fromJSON` consumers. Require a positive whole JSON number literal within the safe integer range, not a defaulted, quoted, decimal, or exponent value. Validate both bounds before emitting either. Validate `build`, `asset`, and `sha256` from `config/llama-cpp-pin.json`; emit only the existing `llama_cpp_build` draw output. Test these `key=value` outputs and a bad second bound that emits neither output. | Fowler |
| D2 | Use the existing `run-council-machine-task.ts run` boundary and the scope used by capture. Reopen the named `job_bounds` opening receipt on the run's opening UTC day, with the same run, attempt, revision, job and shard, and verify its Parquet before placing its original bytes in the listener's private state. Record the same `workflow-task` with a null subject through the shared timer, Host Probes start/stop, and Task Performance write/readback path. The private listener opts into profiling for the job; change no settings. Preserve the distinct task writer (`job: null`, producer `host-probes`) and link to the opening envelope's `unit_id`, not the file ID. | Fowler |
| D3 | Extract the opening/readback and record primitives without changing judge, preparation or settlement behavior. On config failure, return nonzero and record `error` if the owned profile closes; cancellation is not success. Missing optional instrumentation never changes the config result or runs the command twice. A genuinely absent opening can support null-linked timing as today; a present but invalid opening cannot. Preserve capture, sealing, uploads, and the collector's refusal. | Fowler |

Table E - PR 1 rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Search a second receipt name or relink the row in collection | It leaves two producer paths that can disagree and makes the collector repair evidence it should verify. | A cross-language naming or receipt migration, plus proof that the inferred link belongs to the original attempt. | Fowler |

### Row #2 - Cut over the model runner and retire Council-only Python

- **Scope:** After PR 1 merges, switch the live model runner to TypeScript, then delete the Python Council runner and duplicate local judge path without removing shared functionality or changing saved data.
- **Files touched:**
  - `.github/workflows/llm-council.yml` (`judge`)
  - `tools/council-caller/src/bind-council-model.ts`
  - `tools/council-caller/src/load-council-cell.ts`
  - `tools/council-caller/src/prepare-council-model-assets.ts` (new)
  - `tools/council-caller/src/own-council-native-model.ts` (new)
  - `tools/council-caller/src/read-council-native-model.ts` (new)
  - `tools/council-caller/src/run-owned-council-shard.ts` (new)
  - `tools/council-caller/src/run-council-shard.ts`
  - `tools/council-caller/src/check-council-runtime.ts`
  - `tools/council-caller/test/council-model-assets.test.ts` (new)
  - `tools/council-caller/test/council-native-model.test.ts` (new)
  - [Retirement file list](#pr-2-retirement-file-list) (second commit)
  - `docs/architecture/publishing/llm-council.md`
  - `docs/reference/ci-model-runtime.md`
  - `TODO/20261207-council-api-migration-plan.md`
- **Acceptance gates:**
  - Local: repeat the scope and type checks in PR 1. Run one Council caller selection with `council-model-assets`, `council-native-model`, `council-machine-task`, `council-similarity-handoff`, and `council-guardrails-handoff` under `test/` (`.test.ts`). Use small real files and an archive for integrity and cache/argv parity, recorded native response data for parsing, and real processes and sockets on Linux for ownership and cancellation. Do not add a Python prerequisite to the live caller, external-network tests, or workflow-source assertions.
  - Retirement: run the existing `plan-council-run`, Similarity and Guardrails handoff, integrity-veto, pinned-ledger, and report tests in `tools/council-caller/test/` without a Python Council command. Retain behavior checks for selection, foreign inputs, old saved evidence, deadline partials and committed rows. Exercise the named draw CSV with the existing holdout sheet tool before removing its old input producer. Use the changed-test selector for the affected shared Python callers and schema/registry checks, not a new workflow-source test.
  - CI: same required merge-candidate gates as PR 1; the sparse check imports the new entrypoints without a child, model download or Machine setup. The final Council path and its caller tests need no Python Council implementation; shared Python coverage and saved-data compatibility stay in CI.
  - Post-merge observation, not a CI gate: use an isolated checkout at fresh `origin/main`. Choose an active Similarity date with pending work, starting with the configured repair window. Check the named date's effective and raw-only `pair-verdicts` via `openPinnedCouncilLedger`; an incomplete read is not evidence of a gap. In scratch, run `night-plan` (manual selection), `prepare`, and `matrix` with one matching invocation and the pinned revision. Require a `ready` receipt with a nonempty draw and a nonempty matrix. Recheck the date from Run 97 rather than assuming it is still pending. If there is no qualifying date, wait; do not dispatch empty work.
  - Dispatch once on `main` with that `date` and `judges=["content-similarity-judge"]`. Record the fresh Actions run ID, Council run ID, attempt, and `headSha` containing both merges; if the branch advanced since preflight, reconcile the inputs at that SHA. Check linked bounds timing, real shard returns, body-free native readiness/shutdown evidence, and a verified serving row for a model-running shard.
  - Close only on landed verdicts: in `council-results-<run_id>`, require `night-published` with `landing: "landed"`, successful exit, and nonzero writes and pushes. Use the `data_delivery_completed` paths and the settlement publication receipt to find the exact verdict file under `state/raw/content-similarity-judge/pair-verdicts/`. Confirm the introducing commit is on `main`, the blob's SHA-256 matches the receipt, and decoded nonempty rows match the judged date and admitted returns (allowing existing settlement sampling fields), with the envelope naming the fresh run, attempt and checkout SHA. A green no-work run, a telemetry-only push, and downloadable verdicts without a matching Git blob do not close the plan.
- **Oracle:** Prove the production owner refuses bad model bytes, a foreign listener or a wrong loaded identity before scoring. A verified child must stay owned through export and the closing scrape. Through the existing recorded native exchanges, both TypeScript judge handoffs must still deliver the expected rows to a disposable Git origin with the Python Council code removed. This proves the lifecycle and scoring boundary, not hosted download time or the live verdict commit.
- **Decisions:**

Table F - PR 2 decisions

| Id | Decision | Authority |
| --- | --- | --- |
| F1 | Keep download and `verify-work` ahead of asset setup. Only a verified model cell describes, restores, downloads or launches assets; setup failure cannot reach work. Preserve partial preparation dispatch, `fail-fast: false`, timeout and wrap-up, and evidence sealing/uploads under `always()`. Remove Python setup, the shared model action call, and the Python judge wrapper from the live job in the cutover commit. | Fowler |
| F2 | Rebind the admitted preset to the checked-out declaration, refuse retired or conflicting references, and match the draw's build to the pin. Keep `actions/cache@v6`, paths `backend/models` and `backend/bin`, and `llm-<digest>-<build>-v5`. The digest is SHA-256 of newline-separated `repo`, `revision`, `file`, `sha256` tuples, with tab-separated fields, weights first and companions in declared order. Stream missing immutable files to `.part`, check SHA-256 and any declared size before rename, and verify the full asset set before launch on both cache hits and misses. Preserve the installed cache layout, including relative library symlinks, on a miss. | Fowler |
| F3 | Fetch the pinned archive into job-private scratch for every model cell. Authenticate only the release metadata request in the setup step; transfer asset bytes over HTTPS without the credential, with bounded transfers and no signed URLs or bodies in logs. Verify the archive against the committed hash before extracting the runtime to private scratch. Launch only from that verified extraction, with its libraries, never from a restored binary. Keep the weights cache reusable: this adds one small runtime archive transfer per cache hit, not another multi-GB weight transfer. | Fowler |
| F4 | Inside the existing Machine wrapper, keep the native child handle in one TypeScript process through readiness, the current `runCouncilShard` scoring calls, verified export, and shutdown. Use the committed explicit loopback origin, absolute verified weights path and selected alias. Preserve native argv semantics, including `--no-context-shift`, the two admitted override groups, bare flags, companions, and best-effort memlock. Reject overrides of owned launch fields and scrub ambient `LLAMA_ARG_*`. Arm Linux parent-death protection with `setpriv` and a same-PID exec that rechecks its parent after arming. Verify start ticks and the sole loopback listener's inode before trusting it. An unexpected exit aborts in-flight work; cleanup sends TERM and, only if needed, KILL to the retained child and reaps it within the existing safety bounds. | Fowler |
| F5 | Use bounded direct loopback GETs with no proxy or redirects: `/health` must report `status: "ok"` within the existing preamble, then `/props` must match the passed model path and alias before any scoring. The pinned build already exposes GET `/props`; `--props` enables POST and is not needed. The selected presets already enable `/metrics`; do not add flags. Recheck ownership at scoring and export, then take a closing scrape from the same owned listener before shutdown. Do not log response bodies or native stdout/stderr; preserve the existing body-free lifecycle events. | Fowler |
| F6 | File `serve-<tenant>` through PR 1's verified recorder against the shard opening, with model alias as subject, complete prompt and generation token/time pairs where valid, and positive context peak if supplied by the server. `model_load_ms` and `elapsed_ms` stay null for serving; unavailable counters do not cause a retry or erase verified work. Startup refusal produces no success manifest; verified deadline partials retain the existing nonzero exit and admission rule. Cleanup failure is reported without masking the original failure or rewriting a completed checkpoint. | Fowler |
| F7 | After the cutover, delete the old Council orchestration, the `council-prepare`, `council-shard` and `council-settle` CLI routes, and the Python implementations of both Council judges where they have no other caller. Do not recreate the old CLI. For the documented manual use, someone asks for one day's article pairs to label: use existing TypeScript `night-plan` and `prepare` in scratch and give the declared CSV to the existing `sample_sheet.py --draw`. That step needs no model or Git publication. | Fowler |
| F8 | Replace test calls to the old Python planner and judges with fixed expected behavior and the existing saved model responses. Exercise the same TypeScript caller, keep failure and delivery assertions, and only then remove retired implementation tests. Keep shared cases in mixed files. Point the existing staging registry entries at their actual TypeScript writers; keep the ledgers, schema bindings, historical producer IDs and read compatibility unchanged. | Fowler |
| F9 | Keep the Python runtime, asset and bounds helpers still used by Digest, canaries or pipeline tests; keep shared process/listener helpers used by Summary Eval and serving evidence used by Digest. Keep story grouping and draw helpers used by Digest or Cluster Stories, independent Similarity evaluation and threshold replay, and shared config validation and ledger readers. Remove only the Council-specific functions in a shared file. | Fowler |

Table G - PR 2 rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Trust the cache key as proof of the restored binary | The commit pins the archive digest, not the restored executable and libraries. | If transfer time is material, price a separate small archive cache with the same digest check on every use; do not relax verification. | Fowler |
| G2 | Split startup and shutdown across steps with a PID file or port-based kill | Neither proves that a later step is stopping the child it started, including after cancellation or PID reuse. | If the stock runner cannot enforce ownership, price a native exec helper and its build and Linux lifecycle checks; do not widen the signals. | Fowler |
| G3 | Wrap llama-server in a new HTTP API or change its settings | The native endpoints supply the needed evidence without a new service or scoring change. | A new service lifecycle and wire contract with no benefit to the migration. | Fowler |
| G4 | Keep the old Council solely to compare outputs in tests | The comparison can use expected rows and existing recorded replies without maintaining a second runner. | Two implementations and test setups to keep in step whenever the workflow changes. | Fowler |

#### PR 2 retirement file list

- **Delete Council-only runtime files:**
  - `backend/utilities/council_machine.py`
  - `backend/utilities/council_matrix.py`
  - `backend/idhazh/council/__init__.py`
  - `backend/idhazh/council/deadline.py`
  - `backend/idhazh/council/event_log.py`
  - `backend/idhazh/council/metrics_sink.py`
  - `backend/idhazh/council/model_selection.py`
  - `backend/idhazh/council/night_plan.py`
  - `backend/idhazh/council/outcome.py`
  - `backend/idhazh/council/performance.py`
  - `backend/idhazh/council/registry.py`
  - `backend/idhazh/council/run_identity.py`
  - `backend/idhazh/council/run_summary.py`
  - `backend/idhazh/council/selection.py`
  - `backend/idhazh/council/session.py`
  - `backend/idhazh/council/tenancy.py`
  - `backend/idhazh/council/trial_paths.py`
  - `backend/idhazh/council/work_files.py`
  - `backend/idhazh/content_similarity_judge/draw_feedback.py`
  - `backend/idhazh/content_similarity_judge/feedback_evidence.py`
  - `backend/idhazh/content_similarity_judge/ledger_reads.py`
  - `backend/idhazh/content_similarity_judge/settle_feedback.py`
  - `backend/idhazh/content_similarity_judge/tenant.py`
  - `backend/idhazh/model_guardrails_judge/__init__.py`
  - `backend/idhazh/model_guardrails_judge/judge.py`
  - `backend/idhazh/model_guardrails_judge/ledger_reads.py`
  - `backend/idhazh/model_guardrails_judge/prompt.py`
  - `backend/idhazh/model_guardrails_judge/settings.py`
  - `backend/idhazh/model_guardrails_judge/tenant.py`
  - `backend/idhazh/similarity/budget.py`
  - `backend/idhazh/similarity/canary_diagnostics.py`
  - `backend/idhazh/similarity/draw_verification.py`
  - `backend/idhazh/similarity/night_totals.py`
  - `backend/idhazh/similarity/probability_diagnostics.py`
  - `backend/idhazh/similarity/sample_diagnostics.py`
  - `backend/idhazh/similarity/sampling_chance.py`
  - `backend/idhazh/similarity/statistics.py`
  - `backend/idhazh/similarity/threshold_move.py`
  - `backend/idhazh/stages/file_pair_verdicts.py`
  - `backend/idhazh/stages/judge_canary_pairs.py`
  - `backend/idhazh/stages/judge_item_pairs.py`
  - `backend/idhazh/stages/judge_model_guardrails.py`
  - `backend/idhazh/stages/pick_item_pairs.py`
  - `backend/idhazh/stages/review_thresholds.py`
- **Edit shared files only at the retired references:**
  - `backend/idhazh/cli.py` (Council-only flags, setup and dispatch; retain shared CLI flags)
  - `backend/idhazh/ledger/staging.py` (the four obsolete Python writer symbols; follow the existing `symbol=None` pattern for TypeScript writers)
  - `backend/idhazh/publication_checks/registry.py` (obsolete code reference in prose only)
  - `backend/utilities/model_runtime.py` (remove only the Council entry `own_native_model`)
  - `backend/utilities/own_native_model.py` (remove `own_named_model` and its private lifecycle; keep shared helpers in F9)
- **Move tests off the deleted runtime:**
  - `tools/council-caller/test/capture-similarity-native.ts` (use the existing TypeScript shard caller to refresh the recorded exchange)
  - `tools/council-caller/test/council-guardrails-handoff.test.ts`
  - `tools/council-caller/test/council-similarity-handoff.test.ts`
  - `tools/council-caller/test/plan-council-run.test.ts`
  - `tools/council-caller/test/prepare-council-oracle.ts`
  - `tools/council-caller/test/prepare-similarity-oracle.ts`
  - `backend/tests/contracts/test_model_guardrails_contracts.py` (validate the same configs through their declared models)
  - `backend/tests/council/__init__.py`
  - `backend/tests/council/_config.py`
  - `backend/tests/council/_imports.py`
  - `backend/tests/council/_tenants.py`
  - `backend/tests/council/test_council_matrix.py`
  - `backend/tests/council/test_council_runs_without_a_judge.py`
  - `backend/tests/council/test_deadline.py`
  - `backend/tests/council/test_events.py`
  - `backend/tests/council/test_failed_records.py`
  - `backend/tests/council/test_lifecycle.py`
  - `backend/tests/council/test_metrics_sink.py`
  - `backend/tests/council/test_night_plan.py`
  - `backend/tests/council/test_preflight.py`
  - `backend/tests/council/test_registry.py`
  - `backend/tests/council/test_run_identity.py`
  - `backend/tests/council/test_run_summary.py`
  - `backend/tests/council/test_selected_runs.py`
  - `backend/tests/council/test_selection.py`
  - `backend/tests/council/test_session.py`
  - `backend/tests/council/test_settlement_events.py`
  - `backend/tests/council/test_trial_paths.py`
  - `backend/tests/council/test_work_files.py`
  - `backend/tests/support/judged_pairs.py`
  - `backend/tests/test_content_similarity_judge_ledger_reads.py`
  - `backend/tests/test_judge_canary_pairs.py`
  - `backend/tests/test_model_guardrails_judge.py`
  - `backend/tests/test_model_runtime.py` (retain shared download, verification and Digest serving cases)
  - `backend/tests/test_review_thresholds.py`
  - `backend/tests/test_review_thresholds_stage.py`
  - `backend/tests/test_similarity_budget.py`
  - `backend/tests/test_similarity_handoff.py`
  - `backend/tests/test_similarity_judge.py` (retain shared prompt, scoring and evaluation cases)
  - `backend/tests/test_similarity_sampling_chance.py`
  - `backend/tests/test_similarity_selection.py` (retain shared selection cases)
  - `backend/tests/test_similarity_statistics.py`
  - `backend/tests/test_similarity_tenant.py`
  - `backend/tests/test_similarity_threshold_advice.py` (retain independent replay cases)
  - `backend/tests/test_similarity_threshold_move.py`
  - `backend/tests/workflows/test_llm_council_workflow.py` (retain shared bound-reader cases)
  - `tests/fixtures/council/selection_tenant.py` (retire with its Python-only tests)
- **Update current documentation links and operator instructions:**
  - `docs/architecture/contracts/ledger-registry.md`
  - `docs/architecture/contracts/persistence.md`
  - `docs/architecture/contracts/schemas.md`
  - `docs/architecture/publishing/committing.md`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - `docs/architecture/publishing/llm-council-dates.md`
  - `docs/architecture/publishing/what-stops-a-broken-day-being-published.md`
  - `docs/architecture/summarize/model-guardrails-canaries.md`
  - `docs/how-to/label-the-similarity-holdout.md`
  - `docs/reference/repository-layout.md`
