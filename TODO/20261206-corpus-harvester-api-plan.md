# Harvest fresh articles in TypeScript

**Last Updated**: 2026-12-06
**Level**: 5 - new corpus format and publication handoff. Plan only.

## 0 - Operating contract

Table A - Intent and execution

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Keep a fresh, bounded collection of cleaned articles and show what actually changed, without making the digest depend on the corpus. |
| A2 | Hard scope - in | One TypeScript harvest operation for scheduled and manually started digests, dedicated harvester config, a clean article store, monthly replacements, and the `harvest-corpus-runs` ledger with its full lifecycle. Fowler owns harvesting, publishing and Python retirement. Susan owns the ledger and its Operations and Data Explorer readings. |
| A3 | Chosen strategy | Use the current digest's saved articles. Skip a bad or duplicate article and try the next on hand. If none can be kept or an update fails, keep the corpus as-is and try fresh input on the next digest. A valid digest still publishes. |
| A4 | ESCALATE triggers | Stop before Level-5 implementation unless authorized. Surface a change to the current-run source, artifact retention, corpus visibility, supported callers or format cutover. If the configured corpus will not fit the job or storage budget, name the measured cause; do not silently lower capacity or shorten an article. |
| A5 | Earlier draft | Supersedes the unshipped [hydration-ledger draft](20261105-corpus-hydration-ledger-plan.md). Do not dispatch that draft or add its second ledger or command. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 4. |
| A7 | Docs and tests | Update the living docs in the PR that changes the behavior. Reuse an existing test if it catches the regression; otherwise add the smallest case to the owning suite. Do not port tests for removed behavior or add duplicate fixtures, workflow-file tests, or browser coverage for the same behavior. |

Table B - Scope exclusions and their cost

| Id | What is out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Searching prior runs, separate backfill/refill/recovery APIs, or fetching extra sources | Too few good articles in one digest means a smaller update or none. The next scheduled run or existing manual digest start gets another fresh batch. | A separate source or replay policy with explicit need and verified inputs. |
| B2 | Legacy body conversion, special seed, or receipt backfill | The corpus starts empty and grows on ordinary runs. Past attempts are not represented in the new ledger. | A distinct consumer requirement and a bounded import with exact provenance. |
| B3 | Updating a held article at the same address or pacing replacements through the month | Corrections to a held page do not replace that entry. The month can reach its target early or fall short. | A different definition of replacement or release schedule. |
| B4 | A separate failure reporter, monthly ledger or writer | An unreached step, killed runner with no terminal evidence, or push that never lands leaves no public observation. | An independent observation source. Committed receipts already give the last verified monthly total. |
| B5 | Redesigning digest recovery, training, or frozen reference sets | Digest recovery keeps its current purpose. Any future training code supplies its own prompts, labels and splits. | A separate request for the affected system. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1 - Status Reckoner

Table C - One mergeable PR per row

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Harvest current digest articles | - | A | DONE | ../stunning-disco | - | corpus-harvester-service |
| C2 | 2 | Register and retain harvest receipts | 1 | B | DONE | ../laughing-spork | - | corpus-run-ledger |
| C3 | 3 | Show corpus progress in Operations | 2 | C | IN_PROGRESS | ../special-succotash | #2346 | corpus-operations-panel |
| C4 | 4 | Switch digest and retire Python harvesting | 1, 2, 3 | D | PENDING | - | - | - |

## 2 - Row #1 - Harvest current digest articles

- **Scope:** Fowler ships the native API, CLI, configuration, cleaned-article store and monthly roll in isolated scratch space, with no production writer enabled.
- **Files touched:**
  - `config/corpus-harvester/harvest-corpus.json` (new)
  - `config/hono-server.json`
  - `services/harvest-corpus/package.json`, `services/harvest-corpus/bun.lock`, `services/harvest-corpus/tsconfig.json` (new)
  - `services/harvest-corpus/src/declare-corpus-contracts.ts`, `services/harvest-corpus/src/load-corpus-settings.ts`, `services/harvest-corpus/src/read-saved-articles.ts`, `services/harvest-corpus/src/prepare-corpus-update.ts` (new)
  - `services/harvest-corpus/src/write-corpus-parts.ts`, `services/harvest-corpus/src/create-corpus-app.ts`, `services/harvest-corpus/src/create-corpus-event.ts`, `services/harvest-corpus/src/serve-corpus-api.ts`, `services/harvest-corpus/src/run-corpus-task.ts` (new)
  - `services/harvest-corpus/test/corpus-window.test.ts`, `services/harvest-corpus/test/corpus-api.test.ts` (new)
  - `services/serve-pipeline-apis/src/declare-api-identity.ts`, `services/serve-pipeline-apis/src/load-settings.ts`
  - `services/serve-pipeline-apis/test/listener-settings.test.ts`, `services/serve-pipeline-apis/test/check-api-dependencies.test.ts`
  - `backend/idhazh/contracts/article_corpus.py`, `backend/tests/contracts/test_corpus_typescript_bindings.py` (new), `backend/idhazh/contracts/__init__.py`
  - `.github/workflows/ci.yml`, `frontend/scripts/test-scope.ts`, `frontend/scripts/tests/test-scope.test.mjs`
  - `docs/reference/harvest-corpus-api.md` (new), `docs/reference/api-routing.md`, `docs/reference/serve-pipeline-apis.md`, `docs/how-to/run-the-gates.md`
- **Acceptance gates:** Local: inspect the changed-test selection from `frontend/`; run the package check, focused native intake and roll tests, existing listener checks and native binding test. Use minimal inputs and reuse the existing Article contract fixtures for parity. CI: normal native and contract gates.
- **Oracle:** Pass a current-run Article batch with a bad file followed by a good one, and no plan, Summary or Eval file, through the real native route. Only eligible distinct bodies enter the verified output. With 4,970 of 5,000 articles and 80 new eligible inputs, fill 30 vacancies and replace at most 50 older articles; a full window with just 20 of 500 monthly replacements left can replace at most 20. Test a repeat of an evicted key, rollover, a changed config, and an over-budget result that leaves active data untouched. This does not prove that a live digest supplies enough eligible articles.

Table D - API, formats and bounds

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | `POST /api/{version}/harvest-corpus` accepts the strict JSON object `{max_items?}` and prepares an update from the owned inputs. `GET /api/{version}/get-corpus-health` checks process readiness; `GET /api/{version}/get-corpus-schema` returns the generated native schema. Each format has its own stable date version and changelog. Use the existing Hono/Bun supervisor on configured loopback group `corpus` at `127.0.0.1:8792`. Only the trusted startup packet names run, attempt, code revision, digest day, trigger, input root, snapshot and scratch paths. The request supplies no URL, path or writer identity, and cannot write Git. | Fowler; [API routing](../docs/reference/api-routing.md) and [native supervision](../docs/reference/serve-pipeline-apis.md). |
| D2 | Use only `.article.json` files from the current digest job's own worker downloads. Validate the saved Article fields and recompute `url_key` from its canonical address before dropping source metadata. Keep nonblank sanitized text from successful extractions without a recorded extraction defect. A corrupt, failed or duplicate file does not stop valid siblings. Filenames and item numbers are not obligations to complete. Do not open the run plan, Summary, Eval or older artifacts, or fetch any URL. An absent group is `no_input`; a group with invalid provenance fails validation. Neither is a batch known to have no eligible articles. | Fowler; `backend/idhazh/stages/work.py`, `backend/idhazh/contracts/article.py`, and the same-run download in `digest.yml`. |
| D3 | `ArticleCorpusRow` is exactly `version`, `url_key` (lowercase canonical-address SHA-256), `captured_at` (UTC, from `Article.fetched_at`), `text` (saved sanitized body, unchanged), and `truncated` (as observed by extraction). UTF-8 JSON Lines, LF. No URL field, title/prompt exchange, generated answer, score, label, split or model dependency. The reference datasets inform separation of text from annotations, not the choice of corpus fields. | Fowler; Article contract and frozen reference datasets 1 and 2. |
| D4 | `corpus/corpus.meta.json` is `ArticleCorpusSnapshot`: `version`, `rows`, ordered `parts: [{sha256, rows, bytes}]`, nullable UTC `rotation_month` (`YYYY-MM`), nullable `month_capacity_rows` and `month_refresh_percent`, `opening_rows_remaining`, and distinct `evicted_keys_this_month`. The empty snapshot has zero rows, empty lists and null month policy. Filenames `corpus/active/<sha256>.jsonl` derive from exact LF bytes. Parts are ordered by admission; verify their bytes, sizes and row counts and unique keys. Keep intact parts, trim only the affected oldest prefix and append new parts. Name reads and deletions from the snapshot, never the tree. Pydantic owns committed shapes; native Zod bindings are checked in CI, not by starting Python in the harvester. | Fowler; [schema rules](../docs/architecture/contracts/schemas.md). Bounded parts stay below the Git host's 100 MiB single-file rejection. |
| D5 | `config/corpus-harvester/harvest-corpus.json` owns `version`, `capacity_rows` (5,000), `monthly_refresh_percent` (10, integer 0-100), `max_items_per_run` (100, above today's digest input ceiling of 80), `max_request_bytes` (4 KiB), `body_read_timeout_ms` (5,000), `max_article_bytes` (16 MiB), `max_input_bytes` (128 MiB), `max_part_bytes` (32 MiB), `max_snapshot_bytes` (256 MiB), `operation_timeout_ms` (45,000), `logging.level` (INFO) and `logging.max_event_bytes` (8 KiB). Persist byte counts in bytes. `max_items` may lower the inspection bound, not broaden the input cohort. Apply size limits before full reads/writes; reject individual invalid records and refuse an over-budget batch or snapshot without partial writes. Proposed safety defaults are not live measurements. Shared listener and ledger/index settings remain in their own schemas. | Fowler; `config/idhazh.json` digest input ceiling and existing job bounds. |
| D6 | Fill vacancies first. At full capacity, replace only the oldest remaining articles from the month's opening window. The allowance is `floor(month_capacity_rows * month_refresh_percent / 100)` minus keys already evicted that UTC month. Growth costs no allowance. Existing keys keep their bytes and age; an evicted key cannot return that month. Append distinct new candidates in stable `captured_at`, then `url_key` order. The first actual change of a new month opens its checkpoint from current config; no unused allowance carries over. Do not touch the snapshot for a batch that changes no rows. Refuse a lowered capacity below the retained count rather than trimming on a scheduled run. | Fowler; selected monthly policy. |
| D7 | Write only to isolated invocation scratch and write `seal.json` last. The versioned seal contains `version`, `observation`, `baseline_manifest_sha256`, and nullable `update`. An update holds `prepared_month` (UTC `YYYY-MM`), `manifest_sha256`, `write_part_sha256s` and `delete_part_sha256s`. The observation binds `run_id`, `attempt`, `git_sha`, `digest_date`, `trigger`, `observed_at_utc`, and the counts and reasons used by the ledger. No verified baseline means a null baseline digest and no update. All paths are fixed or derived from verified digests. A prepared update is not a landed success. Log shared trace-linked CloudEvents; `--log-level` and `--quiet` filter logs, not terminal evidence. No sensitive inputs, paths or exception text in results or logs. Record task performance through the existing path when available. | Fowler; `@idhazh/common-contracts` and [task recording](../docs/reference/task-performance-api.md). |
| D8 | Return native JSON with validated result and trace headers. Success means a prepared update or an explicit no-change result; typed refusal or timeout is nonzero for the CLI. Use the standard method/body/size checks. A listener accepts one work request; an ambiguous call is reconciled from its seal, not resubmitted. Both manual and scheduled production calls use this one operation. | Fowler; native Top stories command precedent. |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- |
| E1 | Reconstruct old batches or fetch another source when a run falls short | Growth does not depend on specific articles; the next digest supplies different candidates. | Retained plan verification or separate network work and access rules. | Fowler |
| E2 | Wrap the Python writer or keep the chat format | Keeps prompt assembly and training dependencies in the collection. | Two runtimes, legacy behavior and a format readers should no longer require. | Fowler |
| E3 | Keep a single growing JSON Lines file | The article count alone cannot keep one blob below the host's file limit. | A tighter byte limit that can refuse otherwise valid growth, or a later storage change. | Fowler |

## 3 - Row #2 - Register and retain harvest receipts

- **Scope:** Susan registers the native receipt, preserves each landed attempt, and wires compaction and expiry before the production writer is enabled.
- **Files touched:**
  - `backend/idhazh/contracts/harvest_corpus_run.py` (new), `backend/idhazh/contracts/ledger_name.py`, `backend/idhazh/contracts/__init__.py`
  - `backend/idhazh/ledger/keys.py`, `backend/idhazh/ledger/raw_files.py`, `backend/idhazh/ledger/staging.py`
  - `packages/common-contracts/src/schemas/envelope.schema.ts`
  - `config/ledgers.json`, `config/idhazh.json` (shared public index budget only), `config/gardener/compact-harvest-corpus-runs.json` (new), `config/gardener/config/idhazh_gardener.json`
  - `backend/tests/contracts/test_native_typescript_bindings.py`, `backend/tests/contracts/test_gardener_config.py`
  - `backend/tests/workflows/test_ledger_staging.py`, `backend/tests/gardener/tasks/test_compaction_lifecycle.py`
  - `docs/architecture/contracts/ledger-registry.md`, `docs/architecture/contracts/state-ledgers.md`
- **Acceptance gates:** Local: shared selector and existing native binding, registry and compaction suites. Extend the existing compaction suite for the attempt behavior in the oracle rather than duplicating the lifecycle matrix. CI: applicable schema, ledger, index and Gardener gates.
- **Oracle:** File two attempts of the same run and a repeated copy through the real ledger door. Daily, monthly and yearly packing preserves both attempts once with their original results. Contradictory rows for one attempt are refused; other ledgers settle as before. This proves lifecycle and identity, not that a real harvest reached publication.

Table F - Public scalar receipt

| Id | Columns | Meaning |
| --- | --- | --- |
| F1 | `version`, `run_id`, `attempt`, `date`, `digest_date`, `observed_at_utc`, `trigger` | UTC strings for dates/instant, integer attempt, and `scheduled` or `manual`. File by the original `observed_at_utc` day, not the source digest day; keep it fixed on push retries. Use the normal Parquet writer columns, with no duplicate identity cells. |
| F2 | `status`, `input_coverage`, `fault_reason?` | Status: `applied`, `unchanged`, `no_eligible_articles`, `no_older_articles`, `monthly_limit_reached`, `no_input`, `corpus_changed`, `failed`. Coverage describes the available input, not the worker plan: `read`, `partial`, `unknown`, `not_read`. Faults are closed codes: `missing_input`, `invalid_input`, `input_limit`, `invalid_snapshot`, `snapshot_limit`, `timeout`, `interrupted`, `write_failed`, `internal`. Do not infer a fault from absent output. |
| F3 | `rows_before?`, `rows_after?`, `new_rows?`, `evicted_rows?`, `newest_captured_at?`, `stored_bytes?` | Int64 counts/bytes and a UTC instant. Verified counts obey `rows_after = rows_before + new_rows - evicted_rows`. Growth is `new_rows - evicted_rows`; actual older articles replaced is `evicted_rows`. Use null when not verified, not an assumed zero. |
| F4 | `rotation_month?`, `capacity_rows?`, `monthly_refresh_percent?`, `month_target_rows?`, `month_replaced_after?` | UTC month and int64 policy and saved progress. Use the verified month of the unchanged or landed snapshot, never relabel a previous month's count as current. |
| F5 | `observed_items?`, `eligible_articles?`, `invalid_items?`, `fetch_failed_items?`, `extract_failed_items?`, `quality_rejected_items?`, `truncated_candidates?` | Int64 counters from assessed files only. Eligible is distinct keys before comparison with the corpus. Invalid, fetch failure, extract failure and quality rejection are separate; truncation is a characteristic of an eligible body, not a failure. Do not guess how many articles the digest intended to produce. |

Table G - Ledger decisions

| Id | Decision | Authority |
| --- | --- | --- |
| G1 | Native Pydantic `HarvestCorpusRun` owns `harvest-corpus-runs`. File under its registered raw prefix. Settle `(date, run_id, attempt)` before the usual highest-attempt rule, so different attempts survive, identical rows count once, and conflicting facts refuse. Reconcile by the named day and its covering records, not a new filename from the current clock. | Susan; [persistence](../docs/architecture/contracts/persistence.md). |
| G2 | Register active `raw-and-compact`, public Explorer consent and the verified index budget. Use the normal Gardener compaction task for daily, monthly and yearly packs and expiry, following `compact-task-performance.json`; retain history after a writer pause. No new schedule or monthly summary ledger. | Susan; [lifecycle](../docs/architecture/contracts/ledger-lifecycle.md). |
| G3 | A receipt can land with a valid digest even if collection failed. `no_input` is confirmed missing input; `no_eligible_articles` is an assessed batch that yielded none; `unchanged` means eligible inputs added nothing. A full window with no allowance reports `monthly_limit_reached`; one with allowance but no opening-window residents reports `no_older_articles`. `corpus_changed` records a draft made obsolete by another publisher; it does not claim an update. Missing evidence or a push that never lands provides no public row. | Susan; actual candidate and observed attempt are distinct. |

Table H - Rejected alternative

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- |
| H1 | Treat a green digest or supplied articles as successful replacement | Neither says the corpus on Git changed. | Incorrect status or a new reporter not based on the committed candidate. | Susan |

## 4 - Row #3 - Show corpus progress in Operations

- **Scope:** Susan adds the **Corpus harvester** panel to Console > Operations, reading the registered harvest ledger through the existing query path.
- **Files touched:**
  - `config/console/operations.json`
  - `frontend/src/lib/console/queries/operations.ts`, `frontend/src/lib/console/operations/operation-reads.svelte.ts`
  - `frontend/src/lib/console/operations/CorpusRunsPanel.svelte`, `frontend/src/lib/console/operations/corpus-run-rows.ts` (new)
  - `frontend/src/routes/console/operations/+page.svelte`, `frontend/tests/console-operations-loading.spec.ts`
  - `docs/architecture/publishing/what-operations-draws.md`
- **Acceptance gates:** Local: extend the existing Operations spec with the corpus reading and its missing-evidence state; use integrated browser smoke on Operations plus one cross-page check. Confirm no unexpected console errors or missing assets. No separate theme or viewport matrix. CI: site build, published columns and affected console journey.
- **Oracle:** Read real filed and packed receipts showing growth, replacement, a failed update, and the next UTC month. Pair the latest status with that receipt's UTC time. Keep the last confirmed reading when a read fails; do not show last month's total as this month's or missing evidence as zero. This proves the reader, not live delivery.

Table I - Public readings

| Id | Decision | Authority |
| --- | --- | --- |
| I1 | Register `corpus-harvester` in the Operations panel config and bind its named-column query to `harvest-corpus-runs`. Use the shared UTC range and staged/bridged/live reads. Show the last recorded outcome with its `observed_at_utc` time, articles stored out of capacity, and replacements this month out of target. Take the greatest verified running replacement count for the month; divide it by capacity for the percent. Put run, attempt, trigger, additions, evictions, rejection counts and causes in a disclosure. No article body, key, address, path or model data in the public view or Explorer. | Susan; [Operations](../docs/architecture/publishing/what-operations-draws.md) and [design system](../docs/concepts/design-system.md). |
| I2 | Say why nothing changed in plain words: no files arrived, none could be kept, there are no older articles left to replace, the monthly limit was reached, or another run updated the corpus. Use unknown for missing evidence and a dated last confirmed value for partial coverage. | Susan; receipt F1-F5. |

Table J - Rejected alternative

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- |
| J1 | Add a chart or load corpus parts in the browser | The status and counters answer the operator's question. | More site work or a change to what content the site serves. | Susan |

## 5 - Row #4 - Switch digest and retire Python harvesting

- **Scope:** Fowler runs the native harvester from the existing digest and removes Python corpus writers; digest recovery remains independent.
- **Files touched:**
  - `.gitattributes`, `.github/workflows/digest.yml`, `.github/workflows/idhazh-gardener.yml`
  - `backend/utilities/digest_publish.py`, `backend/utilities/digest_assemble.py`, `backend/utilities/digest_recover.py`, `backend/utilities/digest_performance.py`
  - `backend/utilities/publication_evidence.py`, `backend/utilities/publication_request.py`, `backend/utilities/publish_to_repo.py`, `backend/utilities/publish_decision.py`
  - `backend/utilities/prepare_corpus_publication.py`, `backend/utilities/read_article_corpus.py`, `backend/idhazh/contracts/corpus_handoff.py` (new)
  - `backend/idhazh/contracts/article_corpus.py`, `backend/idhazh/contracts/__init__.py`, `backend/idhazh/ledger/staging.py`, `backend/tests/contracts/test_corpus_typescript_bindings.py`
  - `backend/idhazh/cli.py`, `backend/idhazh/corpus.py`, `backend/idhazh/stages/harvest.py`, `backend/idhazh/contracts/corpus.py`
  - `backend/idhazh/contracts/app_config.py`, `backend/idhazh/contracts/knobs/finetune.py`, `backend/idhazh/contracts/knobs/evaluation.py`, `config/idhazh.json`
  - `backend/idhazh/contracts/knobs/reference_dataset.py` (new home for the independent config model)
  - `backend/idhazh/gardener/tasks/corpus_squash.py`, `backend/utilities/corpus_squash_due.py`, `backend/utilities/corpus_history.py`
  - `backend/utilities/build_reference_dataset.py`, `backend/utilities/reference_set.py`, `backend/utilities/data_wrangler.py`, `backend/utilities/measure_budgets.py`, `backend/utilities/measure_declared_wholes.py`, `notebooks/finetune.ipynb`
  - `corpus/corpus.jsonl` (retire), `corpus/corpus.meta.json` (empty current snapshot), `corpus/holdout.txt` (retire as rolling-corpus state), `corpus/corpus-squash.meta.json` (new)
  - `backend/tests/workflows/test_digest_publication.py`, `backend/tests/workflows/test_digest_recovery.py`, `backend/tests/workflows/test_publish_decision.py`, `backend/tests/workflows/test_corpus_squash_due.py`, `backend/tests/workflows/test_prune_push.py`
  - `backend/tests/gardener/test_shared_publisher.py`, `backend/tests/gardener/test_corpus_history.py`, `backend/tests/gardener/test_control_fingerprints.py`, `backend/tests/gardener/test_runner.py`
  - `backend/tests/test_corpus_harvest.py`, `backend/tests/test_data_wrangler.py`, `backend/tests/test_measure_budgets.py`, `backend/tests/test_reference_dataset.py`, `backend/tests/test_reference_set.py`
  - `backend/tests/contracts/test_app_config.py`, `backend/tests/contracts/test_model_registry.py`, `backend/tests/contracts/test_retention_knobs.py`, `backend/tests/contracts/test_schema_drift.py`, `backend/tests/contracts/test_corpus_meta.py`, `backend/tests/contracts/_fixtures.py`
  - `tests/fixtures/contracts/app-config/every-knob-differs-from-the-committed-config.json`, `tests/fixtures/contracts/corpus-meta/window.json`, `tests/fixtures/contracts/corpus-row/harvested.json`
  - `tests/fixtures/reference-dataset/overlapping-corpus/corpus.jsonl`, `tests/fixtures/reference-dataset/overlapping-corpus/holdout.txt` (retire with the obsolete rolling-corpus overlap tests)
  - `docs/reference/harvest-corpus-api.md`, `docs/reference/github-actions.md`, `docs/reference/repository-layout.md`, `docs/architecture/publishing/committing.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/contracts/state-ledgers.md`, `docs/architecture/contracts/persistence.md`
  - `docs/architecture/summarize/model-boundary.md`, `docs/architecture/summarize/prompt.md`
  - `docs/concepts/adaptive-pruning.md`, `docs/concepts/growing-reads.md`, `docs/concepts/partitions.md`, `docs/concepts/vision.md`
  - `docs/concepts/config/idhazh-gardener.md`, `docs/concepts/config/model-file.md`, `docs/concepts/config/summary-length.md`, `docs/how-to/fine-tune-a-model.md`, `docs/how-to/measure-a-classifier.md`, `docs/reference/benchmarks/articles-that-state-a-whole.md`
  - `TODO/20261105-corpus-hydration-ledger-plan.md` (close superseded rows; do not ship the old work)
- **Acceptance gates:** Local: shared selector; extend the existing digest publication test for the corpus group on a local bare origin, and reuse the recovery, native contract and Gardener checks listed in Table L. CI: normal applicable gates once. After merge, observe the next scheduled harvest that has eligible input: check the committed receipt, corpus change, elapsed time and Operations reading. Do not dispatch a data-writing workflow as a test.
- **Oracle:** Against one corpus with 20 replacements left, let two otherwise valid digests prepare from the same snapshot. One lands its update and receipt. The other lands its digest without spending those positions again or rereading worker files. Repeat with no input and a failed seal: the previous corpus is intact, only a verified failure/no-input receipt may accompany the digest, and the next independent digest can add different articles. Foreign or invalid digest output still refuses publication. This proves isolation, not article supply.

Table K - Integration and retirement

| Id | Decision | Authority |
| --- | --- | --- |
| K1 | Run one optional harvest after the current digest has downloaded its worker files. Scheduled and existing `workflow_dispatch` runs take the same path. Keep today's plan and item retention and worker files unchanged. Corpus setup, startup and profiling cannot gate assembly. Remove only the Python harvest call from digest assembly recovery; that workflow still restores and publishes a digest using its own existing checks. | Fowler; `digest.yml`, `digest_recover.py`, and actual digest machine receipt allowlist. |
| K2 | Prepare against a pinned snapshot. An opt-in check in the existing publisher runs after fetching the proposed parent and before candidate matching on the first submission and each retry. Confirm G1 has no existing attempt and verify the same sealed update, manifest baseline, affected path entries and preparation month. If those still match, the same draft may travel with the digest. If another run advanced the corpus, the month changed before submission, evidence is invalid, or time is tight, drop the optional update; do not rebuild, refetch or replay it. No other publisher gains this behavior. | Fowler; `publish_to_repo.py` and `PublicationRequest` own baseline and authority checks. |
| K3 | Keep mandatory evidence separate until the optional group passes its checks. Grant only the named snapshot, verified content-addressed writes and exact obsolete parts, and the receipt's raw day. Use the private candidate to validate and attach those changes without deleting active checkout files or admitting unverified scratch bytes. One commit saves all corpus changes and the verified receipt; no corpus write without its receipt. On optional failure preserve the mandatory checks and files. A typed failure or `corpus_changed` row can accompany the digest only when verified. Corpus bodies stay out of mandatory digest and Pages inputs. | Fowler/Susan; [publication](../docs/architecture/publishing/committing.md) and F1-F5. |
| K4 | Drain old digest/recovery/history jobs before switching formats. Start empty and carry only the verified history-cleanup date into the separately versioned `CorpusSquashCheckpoint` (`version`, nullable UTC `last_run`); Gardener alone writes it. Keep history cleanup cadence, retention and lease. No manual Git history rewrite. Force LF checkout bytes for the new parts and keep them out of union merging and site inputs. | Fowler; actual Gardener readers, `.gitattributes`, and `publish_decision.py`. |
| K5 | Complete Table L in this PR, so the switch leaves no old entry point, stale instructions, or tests that defend retired behavior. | Fowler; current read/write call sites. |
| K6 | The referenced 06Dec job ran the old optional Python step and logged a skip under its seven-day rule. That proves neither a failed harvest nor a performance sample. The old retry code can still reopen corpus inputs after that step; K2 removes this coupling rather than changing the intended nonblocking behavior. | Content refresh run `47638265188`, job `146059150522`; `digest_assemble.py`. |

Table L - Cleanup and documentation tasks

| Id | Task | Done when |
| --- | --- | --- |
| L1 | Remove old code and settings | The Python harvest command, writer and replay, obsolete `data_wrangler.py` and `reference_set.py` entry points, corpus-bound notebook, legacy models and harvest-only settings are gone. Measurement tools read the new named files. Keep the independent `reference_dataset` settings, frozen examples and summarizer unchanged. |
| L2 | Remove obsolete tests and fixtures | Delete Python-harvest, wrangler and corpus-backed reference-set tests for the old cadence, prompt and score rules, refill/backfill and training holdout. Remove the old contract and rolling-corpus overlap fixtures and their registrations once their last test goes. Remove obsolete config expectations instead of keeping retired keys for tests. |
| L3 | Keep necessary coverage | Keep native checks for distinct keys and verified LF checkout bytes and the digest publication oracle for failure and competing updates. Adapt existing squash due-check and lease tests to the separate checkpoint; retain invalid-date and null handling without a second suite. Keep the existing digest recovery, independent reference split and measurement checks. |
| L4 | Remove obsolete docs and links | Retire `docs/how-to/fine-tune-a-model.md` with the removed tool and notebook. Fix inbound links and remove the old Python commands, seven-day rule and holdout instructions from current docs. Preserve dated benchmark results and frozen examples; do not present them as current instructions. |
| L5 | Update the new docs | The API reference names the manual digest start, dedicated config and outcomes. The publishing and Gardener docs describe the actual cutover, nonblocking failure and history checkpoint. The registry and Operations docs describe the receipt, retention and missing evidence. Put each fact on its owning page and link instead of duplicating it. |
| L6 | Check for leftovers | Search active code, tests and docs for retired commands, imports, config keys and fixture links. No live references remain; historical references are left intact. |

Table M - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- |
| M1 | Keep both production writers, or convert old chat rows | A clean start needs no migration and one writer owns replacements. | Reconcile formats and monthly limits across writers. | Fowler |
| M2 | Rerun corpus work on a stale push or stop a valid digest | The next normal run has fresh articles. Corpus failure is not digest failure. | Replay machinery, additional reads and retry time, or unnecessary missed digests. | Fowler/Susan |
