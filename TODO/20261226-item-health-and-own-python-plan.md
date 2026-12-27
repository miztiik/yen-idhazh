# Reshape the item-health row and move our own Python to TypeScript

**Last Updated**: 2026-12-27
**Level**: 5 for Row 4 (a persisted contract); 4 for Rows 6 and 7; 3 for every other row

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | The item-health row carries columns that are empty, copied elsewhere or read by nothing, cannot say which section and tags an article earned, and Python tools and tests of our own still hold its shape. |
| Hard scope - in | Section and tag lists on item-health, with tags that can appear. Removal of the columns Row 4 lists. Deletion of the drift review, of the plan-status and chart-label tools with everything written about them, and of the tools nothing runs. TypeScript replacements for the test-site builder, the documented tools and the config checks. Deletion of the rest of our Python that nothing kept needs. |
| Hard scope - out | See the table below. |
| ESCALATE triggers | (1) A column added or removed beyond the lists in Row 4, or a reader of a removed column that cannot move without losing a drawn figure. (2) No tag similarity bar separates right tags from wrong ones in Row 4's score table. (3) Row 3's builder cannot reproduce the Python builder's files and rows. (4) A kept service or the encoder study imports a module Row 7 would delete. |
| Chosen strategy | Move every reader off a column before its writer drops it; delete what nothing runs and port only what is still used. Fowler (contracts, sequence), Andre (tag bar), Jony (panels). |
| Execution | Autonomous orchestrator per docs/how-to/execute-a-plan.md. Parallel N = 2: rows share the CI workflow, the test selector and the Console. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 2 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

| What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- |
| Replacing spaCy, GLiNER, UniEval and BERTopic | The digest Work job keeps one Python service, and CI keeps Python for these services | A TypeScript library that reproduces their recorded output |
| The encoder study scripts and an encoder performance ledger | The Python package keeps its config loader and the contracts the study imports | The encoder performance ledger plan |
| Track topics and its ledger | BERTopic stays Python | A plan for that service |
| Choosing two sections for one article | A story spanning two sections files under one | A labeller change plus the site's section counts |
| Drawing Sections and Tags | Sections and tags are saved but not drawn | The Voices plan row "Draw Sections and Tags through the query door", reading `section_ids` and `tags` |
| The empty `carried_by`, `watchlist_hit` and `on_front_page` in published days | The reader payload keeps three empty fields | A digest-day contract change |
| Run settings repeated on every row: `model_quantisation`, `n_ctx_configured`, `n_parallel`, `n_threads`, `n_batch`, `temperature`, `summary_budget_tokens` | The same values in every row of a run | A per-run settings record the charts reading them can join |

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Delete the drift review | - | A | DONE | .tmp_w1 | - | - |
| 2 | Delete the tools nothing runs | - | A | DONE | .tmp_w2 | - | - |
| 3 | Build the test site in TypeScript | - | A | DONE | .tmp_w3 | - | row3 worker |
| 4 | Give item-health its new shape | 2, 3 | B | DONE | .tmp_w5 | - | - |
| 5 | Move the documented tools to TypeScript | - | C | DONE | .tmp_w7 | - | - |
| 6 | Check every config file in TypeScript | - | C | DONE | .tmp_w4 | - | - |
| 7 | Delete the rest of our Python that nothing kept needs | 1, 2, 3, 4, 5, 6 | D | DONE | .tmp_w8 | - | - |

## 2. Row 1 - Delete the drift review

- **Scope:** The weekly drift review workflow, its script, module, tests, settings and docs are removed.
- **Files touched:**
  - Delete: `.github/workflows/drift.yml`, `backend/utilities/drift_report.py`, `backend/idhazh/drift.py`, `backend/tests/test_drift.py`.
  - Edit: `config/idhazh.json`, `backend/idhazh/contracts/app_config.py`, `backend/idhazh/contracts/knobs/evaluation.py`, `backend/tests/contracts/test_schema_drift.py`, `backend/tests/workflows/test_ci_selection.py`, `frontend/scripts/tests/test-scope.test.mjs`.
  - Docs: `docs/architecture/sources/i-feed.md`, `docs/architecture/what-still-runs-in-python.md`, `docs/concepts/evaluation.md`, `docs/concepts/growing-reads.md`, `docs/how-to/onboard-a-ledger.md`, `docs/reference/ci-dispatch-inputs.md`, `docs/reference/github-actions.md`.
- **Acceptance gates:** Local: the project test selector over the CI-selection and config specs. CI: the selected checks.
- **Oracle:** A whole-tree search for `drift_report`, `idhazh.drift`, `drift.yml` and `DriftConfig` finds nothing, and the app config loads without a `drift` block. It cannot find a reader of the setting built from a computed name.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The review is deleted, not ported: its only alert opens a GitHub issue, and issues are disabled on the repository. | Fowler |
| 2 | The contract-sync and plan-status checks that also use the word "drift" are other things and are not touched by this row. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Port it to TypeScript | Nothing receives its result | A TypeScript report over evaluation rows and a new place to deliver it | Fowler |

## 3. Row 2 - Delete the tools nothing runs

- **Scope:** The `idhazh telemetry` commands, the model-call report, the chart-label tool and the plan-status tool are removed with their contracts, tests, fixtures, docs and plan entries.
- **Files touched:**
  - Delete: `backend/utilities/pipeline_artifact_analyzer.py`, `backend/utilities/visual_labels.py`, `backend/utilities/plan_status.py`, `backend/idhazh/cli.py`, `backend/idhazh/__main__.py`, `backend/idhazh/telemetry/cli.py`, `backend/idhazh/telemetry/inventory.py`, `backend/idhazh/telemetry/item.py`, `backend/idhazh/telemetry/spans.py`, `backend/idhazh/evals/visual_labels.py`, `backend/idhazh/contracts/visual_label.py`, `backend/tests/test_pipeline_artifact_analyzer.py`, `backend/tests/test_plan_status.py`, `backend/tests/test_visual_label_eval.py`, `backend/tests/test_visual_label_review.py`, `backend/tests/contracts/test_visual_labels.py`, `backend/tests/telemetry/test_item_command.py`, `tests/fixtures/contracts/visual-label-draw/`, `tests/fixtures/contracts/visual-label-row/`, `docs/how-to/analyze-a-pipeline-artifact.md`.
  - Edit: `pyproject.toml`, `backend/idhazh/contracts/__init__.py`, `backend/tests/contracts/_fixtures.py`, `backend/tests/conftest.py`, `backend/tests/test_command_logging.py`, `services/digest-publisher/src/digest-review-queue.ts`, `docs/how-to/run-the-pipeline.md`, `docs/how-to/author-a-plan.md`, `docs/how-to/execute-a-plan.md`, `docs/concepts/telemetry.md`, `docs/concepts/evaluation.md`, `docs/reference/agent-notes/gates-and-builds.md`, `docs/reference/agent-notes/shell-and-tools.md`, `docs/architecture/what-still-runs-in-python.md`, `TODO/20260823-known-defects-plan.md`, `TODO/20260911-execution-order.md`, `TODO/20260930-57-upkeep-tasks-switch-on-plan.md`.
- **Acceptance gates:** Local: the project test selector over the command and config specs. CI: the selected backend and application checks.
- **Oracle:** The package installs; a search finds no import of a deleted module and no mention of the plan-status or chart-label tool outside git history. It cannot find a person who ran a tool by hand.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The Data Explorer answers day counts and single-article lookups from `item-health`; the per-article timing tree goes with the command. | Fowler |
| 2 | The review artifact keeps its contact sheet; its queue file stays only if something besides the label tool reads it. | Fowler |
| 3 | Resuming a plan uses the worktree list, the branch list and the open pull requests, read against the Status Reckoners. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Port the model-call report | No run reads it; the captures stay in run artifacts | About a thousand lines of TypeScript | Fowler |

## 4. Row 3 - Build the test site in TypeScript

- **Scope:** A TypeScript builder writes the test site the browser specs use, and the frontend CI job installs no Python.
- **Files touched:**
  - Add: `frontend/scripts/build-canary-day.ts`.
  - Delete: `backend/utilities/build_canary_day.py`, `frontend/tests/support/backend-python.ts`, `backend/tests/test_canary_day.py`, `backend/tests/test_canary_packing.py`.
  - Edit: `frontend/scripts/build-canary.mjs`, `frontend/scripts/run-checks.ts`, `frontend/scripts/tests/test-scope.test.mjs`, `frontend/tests/support/build-canary-day.ts`, `frontend/tests/support/console-sources.ts`, `frontend/tests/support/published.ts`, `frontend/tests/canaries.spec.ts`, `frontend/tests/console-canary-host-halves.spec.ts`, `frontend/tests/console-pipelines-native.spec.ts`, `frontend/tests/ledger-copy.spec.ts`, `frontend/tests/recorded-slices.spec.ts`, `backend/tests/contracts/test_run_shards.py`, `backend/tests/contracts/test_two_call_ledgers.py`, `.github/workflows/ci.yml`, `docs/architecture/what-still-runs-in-python.md`.
- **Acceptance gates:** Local: the listed browser specs through the project test selector. CI: the frontend job with no Python setup step.
- **Oracle:** For the same inputs, the new builder writes the same named files, with the same parsed JSON and the same decoded ledger rows, as the Python builder, compared once before the Python builder is deleted. It cannot settle whether the fixture covers what readers do.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The builder writes ledger rows through `packages/ledger-file-writer`, the path the Python builder already crosses. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Update the Python builder when Row 4 changes the row | Keeps a Python copy of the row | The row change edits two languages | Fowler |

## 5. Row 4 - Give item-health its new shape

- **Scope:** Item-health gains `section_ids` and `tags`, drops the columns listed below, every reader moves with it, and the tag bar is set so tags can appear.
- **Files touched:** re-derive with a search for every removed name before the row starts.
  - Contract: `packages/common-contracts/src/schemas/item-health-row.schema.ts`, `packages/common-contracts/src/item-health-column-readers.ts`, `packages/ledger-file-writer/src/admission/item-health.ts`, `services/feed-ingest-plan/src/read-ledger-history/item-health-version.ts`, `tools/check-publication/src/python-owned-ledger-projections.ts`.
  - Writers: `services/digest-worker/src/build-digest-item-health-row.ts`, `services/digest-worker/src/record-digest-item-timing.ts`, `services/digest-worker/src/process-digest-shard-work.ts`, `services/digest-worker/src/build-digest-pipeline-inputs.ts`, `services/digest-worker/src/record-digest-visual-attempt.ts`, `services/digest-worker/src/record-digest-work-events.ts`, `services/digest-worker/src/prepare-digest-record-delivery.ts`, `services/digest-worker/src/run-digest-shard.ts`, `services/digest-worker/src/run-retained-digest-calls.ts`, `services/digest-worker/src/write-digest-item-members.ts`, `services/host-probes/src/task-profile/item-window-schema.ts`, `services/host-probes/src/task-profile/item-window-collector.ts`, `backend/digest-publication/src/build-census-row.ts`, `backend/digest-publication/src/classify-census-article.ts`, `backend/digest-publication/src/write-canary-digest-fixture.ts`, `backend/digest-publication/src/build-day-metrics.ts`, `backend/digest-publication/src/aggregate-day-metrics.ts`, `backend/digest-publication/src/read-digest-worker-items.ts`.
  - Readers: `frontend/src/lib/server/ledger-rows.ts`, `frontend/src/lib/server/payload.ts`, `frontend/src/lib/console/queries/voices.ts`, `frontend/src/lib/console/queries/pipelines.ts`, `frontend/src/lib/console/queries/machine.ts`, `frontend/src/lib/console/voices/fetch-time.ts`, `frontend/src/lib/console/voices/FetchTimePanel.svelte`, `frontend/src/lib/console/voices/why-chosen.ts`, `frontend/src/lib/console/voices/WhyChosenPanel.svelte`, `frontend/src/lib/console/voices/feeds-failed.ts`, `frontend/src/lib/console/pipelines/run-timeline.ts`, `frontend/src/lib/console/pipelines/stage-timings.ts`, `frontend/src/lib/console/duration-cohort.ts`, `frontend/src/lib/console/machine/article-cost.ts`, `frontend/src/lib/console/machine/counters.ts`, `frontend/src/lib/console/machine/records.ts`, `frontend/src/lib/console/machine/query-groups.ts`, `frontend/src/lib/console/machine/memory-timeline.ts`, `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/routes/console/voices/ranking/+page.svelte`, `config/console/voices.json`, `tools/small-model-tests/src/pick-articles.ts`.
  - Tag bar: `config/idhazh.json`.
  - TypeScript tests: `packages/common-contracts/test/item-health-row.schema.test.ts`, `packages/ledger-file-writer/test/stored-ledger-admission.test.ts`, `packages/ledger-file-writer/test/settle-ledger-specials.test.ts`, `packages/ledger-file-writer/test/parquet-parity.test.ts`, `backend/digest-publication/test/build-census-row.test.ts`, `backend/digest-publication/test/assemble-digest-day.test.ts`, `backend/digest-publication/test/write-digest-evaluations.test.ts`, `services/digest-worker/test/build-digest-item-health-row.test.ts`, `services/digest-worker/test/digest-model-exchange.test.ts`, `services/digest-worker/test/digest-shard.test.ts`, `services/digest-worker/test/prepare-digest-record-delivery.test.ts`, `services/digest-worker/test/record-digest-performance.test.ts`, `services/digest-worker/test/record-digest-visual-attempt.test.ts`.
  - Console specs: `frontend/tests/console-article-cost.spec.ts`, `frontend/tests/console-canary-host-halves.spec.ts`, `frontend/tests/console-chrome.spec.ts`, `frontend/tests/console-host-spans.spec.ts`, `frontend/tests/console-item-cost.spec.ts`, `frontend/tests/console-machine-data.spec.ts`, `frontend/tests/console-machine-split.spec.ts`, `frontend/tests/console-machine.spec.ts`, `frontend/tests/console-panel-queries.spec.ts`, `frontend/tests/console-pipelines-lifecycle.spec.ts`, `frontend/tests/console-pipelines-native.spec.ts`, `frontend/tests/console-pipelines-retained-item-cost.spec.ts`, `frontend/tests/console-pipelines-retained-window.spec.ts`, `frontend/tests/console-pipelines-timeline-page.spec.ts`, `frontend/tests/console-pipelines-window-page.spec.ts`, `frontend/tests/console-voices-fetch-time.spec.ts`, `frontend/tests/console-voices-journey.spec.ts`, `frontend/tests/day-metrics.spec.ts`, `frontend/tests/live-telemetry.spec.ts`, `frontend/tests/memory-timeline.spec.ts`, `frontend/tests/recorded-slices.spec.ts`, `frontend/tests/served-day.spec.ts`, `frontend/tests/support/machine-rows.ts`, `frontend/tests/support/panel-drivers/pipelines.ts`, `frontend/tests/support/pipelines-ledgers.ts`, `frontend/tests/support/telemetry-row.ts`.
  - Python copy of the row: `backend/idhazh/contracts/item_health.py`, `backend/idhazh/contracts/__init__.py`, `backend/idhazh/native_ledger.py`, `backend/tests/contracts/test_cell_shapes.py`, `backend/tests/contracts/test_closed_vocabularies.py`, `backend/tests/contracts/test_frontend_console_lists.py`, `backend/tests/contracts/test_ledger_columns.py`, `backend/tests/contracts/test_native_typescript_bindings.py`, `backend/tests/contracts/test_machine_join.py`, `backend/tests/contracts/test_reader_row_shapes.py`, `backend/tests/contracts/test_source_classification_history.py`, `backend/tests/contracts/test_stamped_boundary.py`, `backend/tests/contracts/test_taxonomy_and_prompts.py`, `backend/tests/retention/_trees.py`.
  - Docs and plans: `docs/architecture/sources/item-health.md`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`, `docs/architecture/summarize/throughput.md`, `docs/architecture/extraction/elements.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/contracts/identity.md`, `docs/concepts/classification.md`, `docs/concepts/telemetry.md`, `docs/concepts/config/summary-length.md`, `docs/reference/host-metrics.md`, `docs/how-to/run-the-pipeline.md`, `TODO/20261222-voices-query-door-and-classification-plan.md` (this row supersedes its row "Carry section and tags on the item-health row" and the fetch-time part of its row "Draw fetch time, source health and yield as time series").
- **Acceptance gates:** Local: the project test selector over the listed specs and the Console type check. CI: the selected application and backend checks. Browser smoke of both Voices tabs, Pipelines and Hardware, including each ledger absent.
- **Oracle:** A compact file written before the change reads through the new contract with removed cells discarded and `section_ids` and `tags` null; a worker row for a labelled article holds its section and tags; an empty list and null stay distinct after compaction; no declared panel query names a removed column. It cannot settle whether the labeller's tags are right.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Commit order: readers move first, then the contract and writers, then the tag bar. | Fowler |
| 2 | Add `section_ids` and `tags`, each a list of distinct slugs: null where no worker labelled the item, empty where the labeller chose none. The labeller still picks at most one section; the contract does not cap the list. | Fowler |
| 3 | Remove, empty in every row: `vertical`, `http_status`, `fetch_ms`, `extract_ms`, `fetch_connect_ms`, `fetch_ttfb_ms`, `robots_ms`, `retry_count`, `retry_total_ms`, `authority_score`, `tier_score`, `feed_weight`, `feed_reliability`, `recency_bonus`, `lens_bonus`, `watchlist_bonus`, `carriage_step`, `carried_by`, `watchlist_hit`, `on_front_page`, `slot_id`, `kv_tokens_at_start`, `label_budget_tokens`. The planner keeps HTTP status, feed weight, reliability, authority and recency in its own ledgers; nothing keeps the rest. | Fowler |
| 4 | Remove, one value in every row or a copy: `source_form`, `visual_plan_ms_is_estimate`, `visual_plan_tokens_written`, `prefix_shared_with_previous`, `recovered`, `stance_gate_open`, `raw_stance_on_change`, `raw_stance_on_economic_power`, `raw_stance_on_state_power`, `raw_stance_on_borders`, `raw_stance_on_personal_sphere`. | Fowler |
| 5 | Remove, read by nothing: `source_chars`, `failed_field`, `run_visual_decision`, `model_wait_ms`, `label_cache_pct`, `summary_cache_pct`, `label_prefill_tokens_per_s`, `label_decode_tokens_per_s`, `summary_prefill_tokens_per_s`, `summary_decode_tokens_per_s`, `cpu_busy_max`, `cpu_busy_min`, `cpu_steal_pct`, `load_1m`, `llama_major_faults`, `os_mem_cached_bytes`, `weights_pinned`. | Fowler |
| 6 | Remove, carried or checked elsewhere: `elements_found`, `element_class`, `span_integrity`, `visual_id`, `llama_rss_peak_bytes`, `canonical_url`, `label_prefill_ms`, `label_decode_ms`, `label_output_tokens`, `summary_prefill_ms`, `summary_decode_ms`, `summary_output_tokens`. The visual-attempt record takes element facts from the extraction step, the day summary stops writing its extraction block, the visual-attempt check stops comparing `visual_id`, and the small-model test reads decode speed from the saved summary and peak memory from task-performance. | Fowler |
| 7 | Remove, held per worker by task-performance or host-fingerprint and drawn by no chart: `python_rss_bytes`, `python_rss_anon_bytes`, `llama_rss_bytes`, `llama_rss_anon_bytes`, `os_mem_total_bytes`, `os_mem_available_bytes`, `os_mem_available_min_bytes`, `cpu_busy_pct`, `cpu_model`. | Fowler |
| 8 | Keep `analyze_ms`, `os_swap_free_bytes`, `os_swap_total_bytes`, `label_kind`, `label_input_tokens`, `label_cached_tokens`, `summary_kind`, `summary_input_tokens`, `summary_cached_tokens`: drawn charts and the low-swap warning read them. | Fowler |
| 9 | `url_key`, the SHA-256 of the article address, stays the identity. The address text is read from the planner's `selected-articles` ledger by `url_key`; that ledger keeps the same retention. Identity checks compare `url_key`. | Fowler |
| 10 | Removed names are discarded on read by the row's preprocess and the ledger admission's retired list. | Fowler |
| 11 | "Why the newest day's articles were chosen" reads the planner's score parts from `selected-articles`; "Where a fetch spent its time" is deleted because no ledger keeps fetch timings. | Jony |
| 12 | The tag bar is set from a CI table of each active tag's highest-scoring recent articles with their scores. | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep `canonical_url` for old rows | New rows resolve through `selected-articles` | On 2026-12-26, 8,928 held rows, all but one a failed attempt dated before 2026-12-09, have their address in no other ledger; keeping it readable means keeping the column | Fowler |
| 2 | A single `section_id` | A second section later means another column change | One column swap when two sections are wanted | Fowler |
| 3 | Rename `python_rss_bytes` to a worker name and keep it | Task-performance already records worker memory per worker, and no chart draws the per-article copy | Two columns on every row | Fowler |
| 4 | Pass planner fetch timings to the worker for the fetch panel | A new handoff field and columns for one panel | A planner field, a worker field and the panel kept | Jony |
| 5 | Stop writing the columns but keep them declared | Empty columns stay queryable and mislead | Nothing now; each later reader must learn which are dead | Fowler |

## 6. Row 5 - Move the documented tools to TypeScript

- **Scope:** The labelling queue, the reference-set builder, reference labelling and scanning, the publication inventory upgrade, the doc checker and the test lock run as TypeScript; the labelling and reference tools expose an API with a command.
- **Files touched:**
  - Add: `services/label-items/`, `backend/digest-publication/src/upgrade-publication-inventory.ts`, `frontend/scripts/check-doc-load.ts`, `frontend/scripts/lock-heavy-gates.ts`.
  - Delete: `backend/utilities/label_queue.py`, `backend/utilities/label_reference_dataset.py`, `backend/utilities/build_reference_dataset.py`, `backend/utilities/scan_reference_articles.py`, `backend/utilities/publication_inventory.py`, `backend/idhazh/publication.py`, `backend/utilities/doc_load.py`, `backend/utilities/gate_lock.py`, `backend/idhazh/evals/labels.py`, `backend/idhazh/evals/evidence.py`, `backend/tests/test_doc_load.py`, `backend/tests/test_evidence.py`, `backend/tests/test_gate_lock.py`, `backend/tests/test_labels.py`, `backend/tests/test_publication_inventory.py`, `backend/tests/test_reference_dataset.py`.
  - Edit: `backend/idhazh/contracts/reference_dataset.py`, `backend/tests/test_named_utility_inputs.py`, `backend/utilities/encoder_origin_probe.mjs`, `frontend/scripts/run-checks.ts`, `frontend/scripts/test-scope.ts`, `frontend/scripts/tests/test-scope.test.mjs`, `docs/how-to/label-the-faithfulness-queue.md`, `docs/how-to/measure-a-classifier.md`, `docs/how-to/run-the-gates.md`, `docs/architecture/publishing/publication-inventory.md`, `docs/reference/agent-notes/gates-and-builds.md`, `docs/reference/documentation-structure.md`, `docs/reference/repository-layout.md`, `docs/reference/source-text-api.md`, `docs/reference/test-selection.md`.
- **Acceptance gates:** Local: the project test selector over the new and replaced specs. CI: the selected application checks.
- **Oracle:** For the same named inputs, each TypeScript tool draws the same records in the same order as the Python tool, compared once before deletion. It cannot settle whether the tool is pleasant to label with.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Labelling and reference tools get an API with a command; the doc checker and test lock stay plain commands, since they serve nothing. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep them in Python | Our own code, not a library worth buying | Python stays installed for them | Fowler |

## 7. Row 6 - Check every config file in TypeScript

- **Scope:** CI validates every committed file under `config/` with TypeScript schemas, without Python.
- **Files touched:** the row's first commit lists every file under `config/` and the check that validates it today.
  - Add: `tools/check-config/`, missing config schemas in `packages/common-contracts/src/schemas/`.
  - Edit: `.github/workflows/ci.yml`, `docs/architecture/contracts/schemas.md`, `docs/how-to/run-the-gates.md`.
- **Acceptance gates:** Local: the project test selector over the new check. CI: the selected checks, including the config check.
- **Oracle:** Every committed config passes the TypeScript check, and every invalid config the Python tests refuse is refused by it. It cannot settle rules no test exercises.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Python's loader stays for the encoder study; it is no longer the CI check. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep Python as the CI check | CI would install Python only to read config | A Python CI job for as long as the check lives | Fowler |

## 8. Row 7 - Delete the rest of our Python that nothing kept needs

- **Scope:** Python that neither a kept service nor the encoder study imports is deleted, with its tests, the native ledger bridge and its CI steps.
- **Files touched:** re-derive before the row starts: every tracked `.py` outside `services/summary_evaluator/`, `services/text_analysis/`, `services/local_api_host/`, `services/track-topics/` and the encoder study's import closure.
  - Delete or edit: `backend/digest-publication/src/read-operator-ledger-command.ts`, `services/faithfulness-scorer/test/check_owned_faithfulness.py`, `tools/check-publication/src/python-owned-ledger-projections.ts`, `.github/workflows/ci.yml`, `pyproject.toml`, `frontend/scripts/run-checks.ts`, `frontend/scripts/test-scope.ts`, `docs/architecture/what-still-runs-in-python.md`.
- **Acceptance gates:** Local: the project test selector over the kept specs. CI: the selected checks.
- **Oracle:** The kept services' and encoder study's specs pass, and a search finds no import of a deleted module. It cannot find an import built at run time.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The encoder study imports `idhazh.config`, which validates the whole app config, so the loader and the config contracts stay until the study is replaced. | Fowler |
| 2 | Published-column lists for the publication check are derived from the Zod row schemas. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Give the encoder study its own config reader now | The study is rebuilt with the encoder performance ledger | A new loader and its tests, thrown away with the study | Fowler |
