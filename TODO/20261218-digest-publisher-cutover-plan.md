# Cut over to the native Digest Publisher

**Last Updated**: 2026-12-18

**Level**: 5 - this changes who writes committed digest and worker payloads.

## 0. Operating contract

Table A - Scope and order

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Publish completed digest work through one native TypeScript service in scheduled runs, retries and recovery; scale Work to selected demand and replace its Python producers in a separate cutover. |
| A2 | Hard scope - in | Remove the obsolete daily and per-run count guards; make the planner's `article_limit` the only batch-size control; keep true site-size checks; admit fresh articles without refusing their already-published siblings; adaptive dispatch; exact-base delivery; native digest day and served-view contracts, Publisher, Work and Record; task performance, corpus and review; explicit handoffs for separate Plan, Work and publication runs. |
| A3 | Hard scope - out | Table B. |
| A4 | ESCALATE triggers | 1. Stop before changing an existing public field, historical read rule, model, prompt, scorer policy or trusted data destination beyond Table D. 2. If preserving required outputs cannot fit the configured job/retry deadline or Pages cap, identify the measured step and price a viable change; do not skip a gate or raise a platform limit. 3. Stop if removing a Python path requires replacing a separate owner in Table B, modifying `AGENTS.md`, or changing `CLAUDE.md` beyond the digest day and served-view ownership wording in section 1a. |
| A5 | Chosen strategy | Remove the production count veto before increasing selection, then land the native Publisher and native Work/Record at their owning boundaries. Use the same typed operations for scheduled and independent workflows. Reuse native model services; keep count-based dispatch, bin packing and recorded worker handoff checks. |
| A6 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 4. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

Table B - What stays outside this change

| Id | What stays out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Replacing spaCy, llama-server, the shared model-server bootstrap or standalone model APIs | Work's article processing and record commands move, but the existing optional spaCy provider and shared model-server bootstrap still require Python. | For spaCy, a supported equivalent with recorded mention/sentence/span parity or a decision to remove those features. For bootstrap, reuse the native model asset/runtime owners after proving cache identity, verified readiness and cleanup for all shared callers. |
| B2 | Rewriting archived digests, changing backfill or canary fixture policy, changing the browser model, or porting independent trial/reporting tools wholesale | Those consumers retain their formats and behavior. Row 4 moves only the day payload readers and writers that depend on the transferred contracts. | A named consumer that needs a new format or behavior. The [earlier encoder plan](20261217-python-out-of-the-digest-path-plan.md) is not a prerequisite; neither the Publisher nor Work introduces a Python encoder client or waits for a benchmark. |
| B3 | A service-tree move or new scheduler; Task Performance outside the digest path | Services remain siblings of `serve-pipeline-apis`; the workflow uses its existing matrix and waiting jobs. Unrelated jobs keep their own measurement policies. | A concrete service ownership conflict, or a hosted measurement showing ready-work, not queueing or model startup, threatens the shard deadline under the configured cap. |
| B4 | Replaying older editions merely to turn their runs green, or duplicating the planner history-window fix (pull request #2503) | The affected edition is already live. The planner-side fix limits avoidable work; the Publisher still needs its own fresh-base duplicate decision. | A named publication gap warrants retained recovery; keep the planner fix with its current owner. |

Table C - Python to TypeScript migration inventory

| Id | Current producer / utility | Replacement and consumer | API or utility, and why | Row |
| --- | --- | --- | --- | --- |
| C1 | `read_selected_articles.py`; `idhazh work --count-items` | `readDigestSelection` over `DigestSelectedArticlesArtifactSchema`; `count-digest-shard.ts` for Work preflight, also used by Publisher and the future worker | Utility. One named file and the planner's counts; no second planner, listener or model startup. | 1 |
| C2 | `stages/assemble.py`, `assemble.py` | Native `backend/digest-publication/src/assemble-digest-day.ts`, used by the single Publisher operation | Producer module behind the API. All modes need the same deterministic producer; no independent assembly service or alternate writer. | 4 |
| C3 | `digest_publish.py:StoryServicesClient` and `cluster-stories/src/run-digest-story-task.ts` Python dispatch | Native owned story clients: `assemble-story-day` and `record-story-clusters`; `select-top-stories` remains the cluster service's existing downstream API | Reuse the APIs for grouping and selection. Only the lead-selector listener group changes name, as specified in D1. | 4 |
| C4 | `assemble.py` search projection, `pack_vectors.py`, `choose_searchable_text.py` | Owned `encode-search-texts` plus native `pack-digest-vectors.ts` / `build-month-search-index.ts`, consumed by Publisher | Reuse the encoder API for the warm model. Readability, signed-int8 packing and writing the JSON/bin index are utilities, not services. | 4 |
| C5 | `render.py`, `publication.py`, `telemetry/publish/dispatch.py`, and assembly's census/ledger calls | Native chart/inventory writers and digest ledger projection functions; the publisher, site build and later planner read their existing outputs | Utilities. They project one validated day or period; reuse the machine text cleaner and `@idhazh/ledger-file-writer`, not another writer API. | 4 |
| C6 | `idhazh site-weight`, `idhazh published-columns`, and Python validation in `frontend/scripts/build-frame-css.mjs` | Node/Bun build utilities and a validated native appearance reader; Publisher, backfill, CI and the shared frontend build use them | Utilities. They read this run's built tree or one config, and run inside the calling task. | 3 |
| C7 | `digest_publish.py:request_for/deliver`, `digest_assemble.py:preparation`, `publish_to_repo.py` | `publish-digest-day` owns admission, fresh-base rebuild and delivery; reuse a native exact-base commit primitive in `@idhazh/data-delivery` | API at the operator boundary. Use a library for exact file delivery, not a second Git API or HTTP policy wrapper. Python's generic publisher remains for independent callers. | 2, 4 |
| C8 | `digest_publish.py published-inputs` | `materialize-published-inputs.ts` takes the observed revision and exact named inputs for the final site build; backfill can use the same standalone utility | Utility. One confirmed tree is input; no new publication. | 4 |
| C9 | `digest_recover.py`, `digest_recovery_download.py`, `digest_recovery_inputs.py`, `digest_recovery_refusal.py` | Same `publish-digest-day` operation with retained source; `restore-digest-inputs.ts` validates and stages one source attempt | API for checked recovery/publish; download and restore stay private utilities. No second publisher, planner or model run. | 4 |
| C10 | `idhazh check-publication` and `publication_checks/` | `check-digest-day.ts` validates the stored day and actual served view through the native contracts | Utility. Scheduled publication, retry, recovery and backfill all run the same gate; no extra listener or Python subprocess. | 4 |
| C11 | `digest_publish.py measure/run fingerprint`, `digest_performance.py`, `telemetry/task_probe.py` for digest tasks | Existing machine API and native timer; Publisher and Work record verified file receipts as specified in Table E | Reuse `record-task-performance`. Timing and receipt admission are caller utilities; do not start a second recorder. | 4, 5, 6 |
| C12 | `prepare_corpus_publication.py`, `download_digest_items.py`, `run_digest_corpus.py` | Native corpus seal admission in Publisher; native `prepare-digest-corpus.ts` drives existing `prepare-corpus-update` | Reuse the harvest API. Artifact acquisition and conditional admission are utilities; harvesting must not grant Git authority. | 4, 5 |
| C13 | `review_queue.py` | `build-digest-review.ts`, called by the optional review step | Utility. It builds a bounded artifact from named inputs, not a publication decision. | 5 |
| C14 | `idhazh work`, `stages/work.py`, its prompt/labels/visual/eval code | `services/digest-worker/src/run-digest-shard.ts` and native item-processing modules used by digest, planted canaries and pipeline tests | One typed shard command. The runner already owns isolation and the model APIs; a worker listener would add another lifetime and a second job-control surface. | 6 |
| C15 | `idhazh record`, `stages/record.py`, `digest_publish.py work` | `record-digest-shard.ts` reads sealed artifacts, files Work rows and hands verified files to native delivery | Utility. Finalization must still run after Work exits or loses the model, with no inference or HTTP app dependency. | 6 |
| C16 | `memory_profiling_control.py`, `start_shard_memory.py`, `report_digest_prompt_budget.py`, digest `close-serving` | Native config/budget and recording tasks use existing `host-probes`, `task-performance`, and the same configured model server | Utilities. They observe the shard or derive its budget; the model and machine endpoints already exist. Move digest call sites, not unrelated consumers. | 6 |
| C17 | Shared `model_refs.py`, `model_runtime.py`, `prove_the_entry.py` called by the `model-server` action; the spaCy service | Retain these independent runtime owners; the native worker calls the existing services rather than replacing their engines | No new API. Model launch is shared setup; spaCy already speaks HTTP. The cost and migration condition are in B1. | - |
| C18 | `digest_assemble.py:require_selected_candidate` | Remove the daily veto; the native Publisher keeps artifact validation and decides duplicates per article on the prepared Git base | No new interface. Delete obsolete policy at the existing boundary; put fresh article admission inside the native Publisher. | 7, 4 |
| C19 | `feed-ingest-plan-workflow-inputs.ts` clamps selection using Python-owned run config; `stages/work.py` uses that cap for the label command | Remove `BOUND_DIGEST_WORK` and the old per-run key. The existing planner API applies `article_limit`; label preparation is bounded by the verified shard | No new API or replacement cap. Keep time limits and validate the payload actually assigned. | 1 |
| C20 | Digest workflow and recovery infer the planner/worker artifact pairing from one workflow run | `resolve-digest-artifact-inputs.ts` resolves a sealed Plan bundle and Work index for the existing `publish-digest-day` operation | The workflow caller resolves authenticated artifacts. Stage operations validate the admitted content and return typed results; none guesses a checkout path or starts another workflow. | 8 |

Table D - Producer and consumer contracts

| Id | Boundary | Contract and cutover |
| --- | --- | --- |
| D1 | Workflow job, task identity and listeners | Keep digest job ID `assemble`, display it as **Assemble and publish digest**, and retain `assemble` as its assembly Task Performance key. Its job-local publisher is `services/digest-publisher`, listener group `digest-publisher`, on loopback port `8799` after checking co-owned ports. Rename only the existing `assembly` listener group to `top-stories`: it selects leads, retains its port and route paths, and never assembles or publishes the digest. Use shared owned-child readiness, request bounds, deadlines and cleanup. Version the map and readiness together. Historical maps remain readable for unchanged groups but cannot start either new group; `assembly` is not a runtime alias. |
| D2 | Operator -> Publisher | `POST /api/<version>/publish-digest-day`. Strict union: `{source:"current", mode:"publish"}` or `{source:"retained", source_run_id, mode}`, where retained mode is `check-only` or `publish` and source ID is a positive decimal string. Trusted startup owns workspace, destination, writer identity, current selection location, planned shard count, and whether writes are allowed; validate all before serving. Admit one command per child; no caller-provided Git revision, file path, URL, permissions or retry count. Health and schema routes are `get-digest-publisher-health` and `get-digest-publisher-schema`. |
| D3 | Planner -> Work and Publisher; source attempt -> Recovery | Reuse the current `selected-articles.json` schema and item-ID/URL derivation; keep rank order, rank offset, UTC time basis and worker assignments. Use the planner's existing `dispatch_count` output for current runs. For recovery read the same latest attempt's authenticated Actions job inventory (the existing `work (N)` jobs), verify a unique contiguous zero-based matrix, and use that count, including empty trailing workers. Never infer dispatch count from present `items-*`, the largest assignment, or today's config. Validate assignments within that source matrix. |
| D4 | Work -> Publisher | Keep exact existing `items-<shard>` names and flat `.article.json`, `.summary.json`, `.health.json`, `.eval.json`, visual-decision and pipeline-input members. Keep downloads separated by shard so names cannot overwrite one another before validation. Read only paths derived from validated item IDs and the source matrix. Preserve source/URL/run/shard checks and shared-input byte agreement. Account for missing work and refuse corrupt or foreign evidence. Recovery verifies latest attempt, revision and archive digest, and refuses missing assigned successful-worker output or a nonempty selection with no retained output. Publisher does not require the future TypeScript worker. |
| D5 | Publisher -> Git and static readers | The TypeScript producer stays under `backend/`; the service owns HTTP, not a second file writer. Zod under `packages/common-contracts` becomes the sole authority for the stored `DigestDay` and served `DigestView` at the writer switch. Migrate their full checks and historical reads without changing the wire formats, paths or model. Retained Python callers that need only part of a day use small read projections bound by field and vocabulary tests; no second full model or generated copy. Other persisted families retain their existing authorities. Preserve the pre-fragment and corrected-day rules. Any necessary wire change needs a dated contract and its read migration in the same cutover. |
| D6 | Publisher -> Delivery | New native closed batch: `base_commit` and named operations. Immutable write: `{kind:"add",path,source_path,sha256}`; replacement adds `{kind:"replace",baseline:{mode,oid}\|null}` with its own `path,source_path,sha256`; deletion is `{kind:"delete",path,baseline:{mode,oid}}`. Mode is `100644`; null replacement baseline requires absence. Independently derived path scopes, not the batch or artifact, authorize operations. Finished Work bytes and accepted fragments are immutable. Rebuild derived outputs, including this run's uncommitted fragment draft, against fetched `main` on `base_moved`. Verify any potentially landed candidate before preparing a retry. |
| D7 | Publisher -> operator / logs | Strict result: `version`, `status` (`landed`, `already-on-main`, `no-changes`, `checked-only`), `date`, `source_run_id`, `source_attempt`, `source_revision`, `items_planned`, `items_published`, `items_failed`, `observed_tip` (null only for check-only), and `receipt_sha256`. Scratch receipt: `version`, `writer`, `base_commit`, sorted `{path,sha256,kind}` writes with `kind` from Table D6, and named deletion baselines; it is evidence, never authority. Typed refusal `version,status:"refused",code`; distinguish input, check, cancellation and delivery failures. Generate OpenAPI from Zod, with a declared route date independent of the schema date. Use `createCloudEvent`/`readCloudEvent`, source `/services/digest-publisher`, types `digest_publish_completed` / `digest_publish_failed`, trace context and counts/timings/codes only. No raw inputs, credentials, capabilities or vectors in events. |
| D8 | Published edition -> later attempt | A retry takes `base_moved` from Delivery, not a new HTTP route. Keep exact completed inputs, rerun selected-candidate admission, rebuild chart/index/console outputs from named inputs, and re-check the rebuilt day. Check-only runs the normal initial gates in private scratch and never pushes, including telemetry. Real recovery uses the source revision on content and the recovery identity on new writes. It does not prepare or apply corpus work. |
| D9 | Completed article -> published edition | Validate the whole input against the selection before filtering. Compare canonical URL keys with the exact base edition and configured published-history window, including on retry. Keep distinct URLs (including distinct resource queries). Only admitted items go in the new fragment; count duplicates as skipped, not failed, in the existing manifest. Preserve accepted fragments and charts. If the completed selection consists entirely of duplicates, leave the edition and its fragment set unchanged; retain the verified attempt evidence separately. |
| D10 | Independent executions | A strict artifact reference is `{run_id,attempt,artifact_id,archive_sha256}`; authenticated metadata binds it to an allowed source in this repository. A dated `selection-evidence.json` seals the unchanged selection bytes, authoritative `dispatch_count` and resolved Work controls. A dated `work-evidence.json` names the exact Plan reference, its actual writer, and each planned shard's terminal outcome and exact artifact reference or explicit absence. Verify the Plan seal and payload membership, not equality of Actions run IDs across stages. Keep the existing retained-source mode separate. |

Table E - Task Performance coverage

| Id | Boundary | Existing record -> target and proof |
| --- | --- | --- |
| E1 | Plan and Work preflight | Plan already records `plan-feed-ingestion` for its verified child. Keep it; preflight emits no new ledger row for counting a file. |
| E2 | Assembly and publication | Replace Python's `assemble` interval with a single native interval on its existing identity. Record `publish-digest-day` for delivery (including fresh-base rebuilds), and `restore-digest-inputs` for recovery intake. The intervals do not overlap; don't record another assembly row on retry. Keep the existing native `encode-texts` receipt where applicable. |
| E3 | Corpus and review | Record one native `prepare-digest-corpus` interval for the optional service call and one `review-digest-day` interval for the bounded review task when admitted. Report disabled/skipped work as such; don't invent a successful timing row for work that did not start. |
| E4 | Work cutover | Replace, don't duplicate, `work` ready-work and `serve-summarizer` model-serving records. Keep per-shard identity, finalized-item count, existing process/cgroup proof and optional null readings. |
| E5 | Receipt handoff | Reuse `withMachineRecording`, `startTaskTimer`, verified opening capture and `record-task-performance`. Reuse a host link only from this execution. Close once on observed success, error or cancellation; a hard kill cannot invent a row. Deliver terminal measurements that finish after the content push via verified append-only telemetry delivery, not by reopening the digest candidate. On check-only retain receipts as evidence artifacts only. Recorder failure never changes the content outcome. |
| E6 | Native API work not yet filed | Record one operation total per task/run/attempt/shard, not one row per HTTP call. Cover grouping/cluster recording/Top stories and search encoding (Row 4), planner `persist-data` (Row 5), and Work's search encoding, faithfulness and source-text work (Row 6); corpus uses E3. Use verified trace-linked timing; sum only observed call durations for a repeated operation and leave wall-clock endpoints null for such totals. Keep service totals separate from workflow/job elapsed, so a retry or nested call is not charged twice. Readiness, schema, cancellation signalling and the recorder itself are not work tasks. |

## 1. Status Reckoner

Table F - Delivery

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | 1 | Use one planner batch limit and scale worker fan-out | 3, 7 | B | DONE | animated-sniffle | #2513 | session |
| F2 | 2 | Commit an exact-base TypeScript batch | 7 | B | DONE | urban-pancake | #2507 | session |
| F3 | 3 | Build and validate the site without Python | - | A | DONE | fuzzy-train | #2509 | session |
| F4 | 4 | Cut scheduled publication and recovery over together | 1, 2, 3 | B | IN-FLIGHT | - | - | - |
| F5 | 5 | Complete native operational utilities and missing task records | 4 | C | PENDING | - | - | - |
| F6 | 6 | Cut Work and Record over to native shard commands | 5 | D | PENDING | - | - | - |
| F7 | 7 | Remove the daily publication veto | - | A | DONE | miniature-chainsaw | #2505 | session |
| F8 | 8 | Run Plan, Work and publication independently | 6 | E | PENDING | - | - | - |

## 2. Use one planner batch limit and scale worker fan-out

### Row #1 - Use one planner batch limit and scale worker fan-out

- **Scope:** Remove the duplicate per-run size guard after the daily veto is gone, raise the existing demand-driven dispatch cap, and use a validated TypeScript preflight before model startup.
- **Files touched:**
  - Edit: `config/feed-ingest-plan.json`, `config/idhazh.json`, `packages/common-contracts/src/schemas/selected-article.schema.ts`, `services/feed-ingest-plan/scripts/feed-ingest-plan-workflow-inputs.ts`, `services/feed-ingest-plan/test/partition.test.ts`, `services/feed-ingest-plan/test/feed-ingest-plan-outputs.test.ts`, `services/feed-ingest-plan/test/feed-ingest-plan-workflow.test.ts`, `.github/workflows/digest.yml`, `backend/idhazh/cli.py`, `backend/idhazh/contracts/app_config.py`, `backend/idhazh/contracts/knobs/run.py`, `backend/idhazh/stages/work.py`, `backend/idhazh/stages/site_weight.py`, `backend/idhazh/site_weight.py`, `backend/utilities/index_sizing.py`, `frontend/src/lib/server/config.ts`, `frontend/tests/console-band.spec.ts`, `backend/tests/contracts/test_app_config.py`, `backend/tests/pipeline/test_assembly.py`, `backend/tests/pipeline/test_desk_field.py`, `backend/tests/test_site_weight.py`.
  - Other direct consumers: `backend/utilities/run_parity_at_basic_level.py`, `backend/utilities/run_parity_at_committed_level.py`, `backend/tests/test_measure_encoder_parity_arms.py`, `tests/fixtures/contracts/app-config/every-knob-differs-from-the-committed-config.json`.
  - New: `services/feed-ingest-plan/scripts/count-digest-shard.ts`.
  - Docs: `docs/architecture/sources/feed-partitioning.md`, `docs/architecture/sources/freshness.md`, `docs/architecture/sources/item-health.md`, `docs/concepts/config/run-limits.md`, `docs/concepts/digest.md`, `docs/concepts/vision.md`, `docs/architecture/publishing/what-drawing-costs-and-what-has-been-retired-for-it.md`, `docs/architecture/publishing/what-the-site-weighs-and-when-it-stops-fitting.md`, `docs/reference/ci-dispatch-inputs.md`, `docs/reference/site-weight.md`, `docs/how-to/run-the-gates.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: list the shared changed-test selection and run the focused planner workflow, partition and output checks plus the named config and worker checks. CI: normal merge-candidate gates. Observe the next scheduled digest: report actual selected/dispatched/finished counts and the slowest shard's queue, startup, ready-work and finish times against the configured shard timeout.
- **Oracle:** An explicit request above the old 80-article limit passes both selection and assigned-shard validation; blank uses the configured default of 100, up from the clamped 80. With the existing size five, 40 selections still dispatch eight, 41 now dispatch nine, and 100 dispatch sixteen instead of eight. Lower the configured cap to twelve in the test: 100 selections then dispatch twelve, without code changes. An empty shard skips startup; every selected ID has exactly one assignment, and malformed or foreign work refuses. This proves allocation and the handoff, not hosted speed or slot availability.

Table G - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| G1 | Reuse `deriveDispatchCount`: `clamp(ceil(selected_count / shard_size), min_shards, max_shards)` after real selection. Set only `partition.max_shards` to sixteen; keep min, size and weighted bin packing. Manual override keeps the existing range/strategy checks. Replace the duplicated cap in dispatch help with a reference to config. | Carmack |
| G2 | Matrix and `max-parallel` use the planner's existing `dispatch_count`. Preserve `fail-fast: false`, missing-plan failure and cancellation behavior. Keep empty manually requested slots visible but skip model startup. The count utility parses the current selection and validates assignment/range and usable text without truncating or invoking Work. Delete `--count-items` and move its actual callers and assertions. | Fowler |
| G3 | Remove the planner clamp, its dispatch environment value and the old app key in this row, with the label command's bound changed to the validated assignment count before larger runs can dispatch. Preserve dated config reads, including the config made by Row 7; no current sizing alias. Remove obsolete count-derived forecasts from remaining Python callers, retaining measured site bytes, alarm and cap. Existing diagnostic tools take the bound from their validated named inputs; this change adds no encoder measurement. | Fowler |

Table H - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| H1 | Let workers spawn workers or size fan-out from artifact count | Those are outputs, often missing on a failed shard; starting work from them gives no credible denominator. | A second scheduler, new credentials and duplicate model restores. | Fowler |
| H2 | Predict runtime from article weights now | The existing estimates guide packing, not generation, cache restoration or queue time. | Collect per-shard runtime/estimated-work pairs on the hosted runner, then change the count rule only if they explain deadline risk. | Carmack |

## 3. Commit an exact-base TypeScript batch

### Row #2 - Commit an exact-base TypeScript batch

- **Scope:** Add the native named-operation delivery primitive needed to publish a digest built from one exact source revision.
- **Files touched:** `packages/data-delivery/src/index.ts`, `packages/data-delivery/src/safe-persist-data-contract.ts`, `packages/data-delivery/src/safe-persist-data.ts`, `packages/data-delivery/test/safe-persist-data.test.ts`, `docs/architecture/publishing/committing.md`.
- **Acceptance gates:** Local: list changed-test selection and run `bun test test/safe-persist-data.test.ts` from `packages/data-delivery`. CI: delivery package and existing Council verified-batch consumer gates.
- **Oracle:** Drive a real local bare origin. Move `main` between preparation and push, including a change to an input not in the write list: the batch must return `base_moved`, not land on a different parent. On the exact parent verify the expected additions, replacement and conditional deletion with no other changes; confirm an already-landed attempt only by re-reading the full intended result. This does not prove that the digest rebuilt the correct files.

Table I - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| I1 | Add `commitPreparedBatch` in the existing delivery library, reusing path, hash, private index and exact-tip compare-and-push primitives. Verify the prepared base is the candidate's sole parent before using that same base as the expected remote tip: no new parent, non-fast-forward update or history rewrite is possible. Verify every operation on the observed tip and type `base_moved`, `lost` and integrity refusal separately. Never advance checkout HEAD/index or change the contract of existing `safe_persist_data` callers. | Fowler |
| I2 | The digest caller owns the retry budget, backoff and rebuilder. The commit primitive takes its remaining deadline, reports observed tip and push count, and neither reruns a producer nor retries a prepared batch on a different base. | Fowler |

Table J - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| J1 | Submit the digest to existing verified batch unchanged | It can reparent when write baselines are unchanged, though one of the digest's read inputs changed; it cannot express the corpus deletions. | Stale projections or a second corpus transaction; neither preserves the existing publication rule. | Fowler |

## 4. Build and validate the site without Python

### Row #3 - Build and validate the site without Python

- **Scope:** Remove Python from the frontend build and finished-site size and column checks while the existing named-day gate remains in service until Row 4.
- **Files touched:**
  - New: `tools/check-publication/package.json`, `tools/check-publication/tsconfig.json`, `tools/check-publication/src/check-built-site.ts`, `tools/check-publication/src/published-ledger-contracts.ts`, `tools/check-publication/src/python-owned-ledger-projections.ts`, `tools/check-publication/test/publication-checks.test.ts`, `packages/common-contracts/src/ledger-catalog.ts`, `packages/common-contracts/src/schemas/appearance-config.schema.ts`, `packages/common-contracts/src/schemas/publication-inventory.schema.ts`, `packages/common-contracts/src/schemas/summary-input-settings.schema.ts`.
  - Edit: `packages/common-contracts/package.json`, `packages/ledger-file-writer/src/index.ts`, `packages/ledger-file-writer/src/parquet/read-verified-table.ts`, `frontend/package.json`, `frontend/package-lock.json`, `frontend/scripts/build-frame-css.mjs`, `frontend/scripts/stage-publication.mjs`, `frontend/src/lib/data/ledger-catalog.ts`, `frontend/src/lib/server/summary-input-settings.ts`, `frontend/tests/appearance-config.spec.ts`, `.github/workflows/ci.yml`, `.github/workflows/backfill.yml`.
  - Contract sources/oracles: `backend/idhazh/contracts/appearance_config.py`, `backend/idhazh/ledger/published_columns.py`, `backend/idhazh/stages/site_weight.py`, `backend/tests/ledger/test_published_columns.py`, `backend/tests/test_site_weight.py`, `backend/tests/contracts/test_native_typescript_bindings.py`.
  - Docs: `docs/architecture/publishing/build-inventory.md`, `docs/reference/github-actions.md`, `docs/reference/site-weight.md`, `docs/how-to/run-the-gates.md`.
- **Acceptance gates:** Local: list changed-test selection; run the native built-site checks, the existing appearance spec and native binding tests. Run the ordinary build with Python unavailable and use its completed tree for the gate. CI: existing site and backend checks on the merge candidate.
- **Oracle:** An ordinary build without Python emits the same CSS and a built inventory whose exact bytes pass at or below the test cap and refuse above it. For published Parquet, preserve current strict fields, accepted historical nullable layouts, rejection of unsupported future stamps and verification of current host rows. This does not exercise a live Pages upload or the separate named-day gate.

Table K - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| K1 | Build the deployment inventory from this run's completed site only. Keep measured bytes, headroom, warning and actual cap; do not port the count-based forecast. Derive published ledger membership from the existing registry, reuse native row/footer validators, and bind only needed Python-owned fields and version differences in CI. Never copy a complete schema or registry. | Fowler |
| K2 | Replace build-time Python reads with small native config projections; preserve defaults, refusals and generated CSS. Switch CI and backfill finished-site checks to the native command. Keep the existing Python named-day gate separate and unchanged until Row 4; the native build and site checks neither invoke nor replace it. | Fowler |

Table L - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| L1 | Substitute source size for built size or copy full Pydantic schemas into TypeScript | Neither validates the actual deployed tree from one contract source. | Lose enforcement on the output or maintain a second registry and full schema copies. | Fowler |

## 5. Cut scheduled publication and recovery over together

### Row #4 - Cut scheduled publication and recovery over together

- **Scope:** Transfer the digest day and served-view contracts and their named-day gate to TypeScript, switch all production publication and recovery callers to the native writer and search encoder, and retire the superseded Python paths in the same merge.
- **Files touched:**
  - Contract and gate: `CLAUDE.md` (section 1a ownership wording only), `packages/common-contracts/src/schemas/digest-day.schema.ts`, `packages/common-contracts/src/schemas/digest-view.schema.ts`, `tools/check-publication/src/check-digest-day.ts`, `tools/check-publication/test/digest-day-checks.test.ts`, `frontend/src/lib/payload/project.ts`, `frontend/scripts/stage-publication.mjs`, `backend/idhazh/contracts/digest_day.py`, `backend/idhazh/contracts/digest_view.py`, `backend/idhazh/contracts/__init__.py`, `backend/idhazh/publication_checks/runner.py`, `backend/idhazh/publication_checks/registry.py`, `backend/idhazh/publication_checks/checks/canary_quarantine.py`, `backend/idhazh/publication_checks/checks/console.py`, `backend/idhazh/publication_checks/checks/pictures.py`, `backend/idhazh/publication_checks/checks/projection.py`, `backend/idhazh/publication_checks/checks/reconciliation.py`.
  - New API: `services/digest-publisher/package.json`, `services/digest-publisher/tsconfig.json`, `services/digest-publisher/src/declare-publisher-contracts.ts`, `services/digest-publisher/src/serve-digest-publisher.ts`, `services/digest-publisher/src/run-digest-publisher.ts`, `services/digest-publisher/src/restore-digest-inputs.ts`, `services/digest-publisher/test/digest-publication.test.ts`.
  - New producer: `backend/digest-publication/package.json`, `backend/digest-publication/tsconfig.json`, `backend/digest-publication/src/publish-digest-day.ts`, `backend/digest-publication/src/assemble-digest-day.ts`, `backend/digest-publication/src/read-digest-worker-items.ts`, `backend/digest-publication/src/pack-digest-vectors.ts`, `backend/digest-publication/src/build-month-search-index.ts`, `backend/digest-publication/src/write-digest-charts.ts`, `backend/digest-publication/src/record-digest-inventory.ts`, `backend/digest-publication/src/record-digest-observations.ts`, `backend/digest-publication/src/project-digest-console.ts`, `backend/digest-publication/src/admit-digest-corpus.ts`, `backend/digest-publication/src/materialize-published-inputs.ts`, `packages/common-contracts/src/schemas/digest-run-fragment.schema.ts`.
  - Wiring: `.github/workflows/digest.yml`, `.github/workflows/digest-recovery.yml`, `.github/workflows/backfill.yml`, `.github/actions/prepare-story-services/action.yml`, `config/hono-server.json`, `config/push-retry.json`, `packages/common-contracts/package.json`, `services/serve-pipeline-apis/src/declare-api-identity.ts`, `services/serve-pipeline-apis/src/load-settings.ts`, `services/serve-pipeline-apis/test/listener-settings.test.ts`, `services/data-delivery/test/data-delivery-api.test.ts`, `services/top-stories/src/read-top-stories-startup.ts`, `services/top-stories/src/run-top-stories-task.ts`, `services/top-stories/src/create-top-stories-server-evidence.ts`, `services/top-stories/test/supervise-top-stories-api.test.ts`, `services/cluster-stories/src/own-story-services.ts`, `services/cluster-stories/src/request-top-stories.ts`, `services/text-encoder/package.json`, `services/text-encoder/src/request-search-vectors.ts`.
  - Retire/limit: `services/cluster-stories/src/run-digest-story-task.ts`, `backend/idhazh/stages/assemble.py`, `backend/idhazh/assemble.py`, `backend/idhazh/cli.py`, `backend/utilities/digest_publish.py`, `backend/utilities/digest_assemble.py`, `backend/utilities/digest_recover.py`, `backend/utilities/prepare_corpus_publication.py`, `backend/idhazh/stages/backfill_vectors.py`, `backend/utilities/build_canary_day.py`. Keep independent Python uses of shared projection helpers only where still called; do not keep a scheduled, retry or recovery assembly producer.
  - Remaining day consumers: `backend/idhazh/publication.py`, `backend/idhazh/telemetry/republish.py`, `backend/idhazh/telemetry/publish/dispatch.py`, `backend/idhazh/telemetry/publish/day_metrics.py`, `backend/idhazh/telemetry/publish/top_stories.py`, `backend/idhazh/render/write.py`, `backend/idhazh/contracts/digest_run_fragment.py`, `backend/utilities/entity_gap.py`, `backend/utilities/index_sizing.py`, `backend/utilities/token_budget.py`, `backend/utilities/review_queue.py`, `frontend/scripts/run-checks.ts`, `frontend/tests/support/build-canary-day.ts`.
  - Behavior and binding: `backend/tests/pipeline/_builders.py`, `backend/tests/pipeline/test_assembly.py`, `backend/tests/pipeline/test_census_prefers_the_record.py`, `backend/tests/pipeline/test_published_charts.py`, `backend/tests/pipeline/test_publish_window.py`, `backend/tests/pipeline/test_recorded_inputs.py`, `backend/tests/pipeline/test_run_shards.py`, `backend/tests/pipeline/test_scorer_sampling.py`, `backend/tests/pipeline/test_top_stories_persistence.py`, `backend/tests/test_assemble_embeddings.py`, `backend/tests/test_day_census.py`, `backend/tests/test_search_index.py`, `backend/tests/workflows/test_ci_selection.py`, `backend/tests/workflows/test_digest_publication.py`, `backend/tests/workflows/test_digest_recovery.py`, `backend/tests/workflows/test_digest_recover_main.py`, `backend/tests/workflows/test_digest_recovery_refusals.py`, `backend/tests/workflows/test_publication_conflict.py`, `backend/tests/contracts/test_top_stories_binding.py`, `backend/tests/contracts/test_frontend_field_set.py`, `backend/tests/contracts/test_frontend_vocabularies.py`, `services/cluster-stories/test/publication-race.test.ts`.
  - Docs: `docs/reference/api-routing.md`, `docs/reference/serve-pipeline-apis.md`, `docs/reference/github-actions.md`, `docs/reference/repository-layout.md`, `docs/reference/task-performance-api.md`, `docs/concepts/pipeline-loop.md`, `docs/architecture/cluster-stories.md`, `docs/architecture/text-encoder.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/publishing/committing.md`, `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md`, `docs/architecture/publishing/the-served-day-and-the-documents-that-stopped-being-written.md`, `docs/architecture/publishing/what-stops-a-broken-day-being-published.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: list changed-test selection; run the Publisher, native day checks, existing search contract, listener/settings and delivery tests plus the binding cases. Port the relevant assertions in `backend/tests/contracts/test_served_day.py`, `backend/tests/contracts/test_schema_drift.py` and `backend/tests/pipeline/test_publication_registry.py`. Validate both stored bytes and the real staged projection, including current, legacy, mixed-label and corrected editions; refuse late-story defects, chart mismatches, bad reconciliation, canary leaks and console-month faults. Use the existing representative browser smoke for the produced site. CI: full merge-candidate gates including the native Publisher, actual built site and consumer checks. Observe the next scheduled publication; no encoder benchmark or live write is a merge gate.
- **Oracle:** Two attempts assemble from one base using saved worker outputs, including one missing shard. The loser adopts the winner's accepted story state from fresh `main`: a newly duplicated URL is skipped, its fresh sibling lands, and the run's counts still reconcile. Replaying only duplicates cannot change the edition or its fragments. A fresh eligible item has a decodable vector at its index offset; retain existing vector and chart bytes, and leave the day publishable if the encoder is unavailable. A retained-source check-only call leaves the origin unchanged. This proves the persisted handoff, not hosted retry duration.

Table M - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| M1 | Introduce the contracts in Table D before the implementation, then flip callers and delete the Python dispatch in the same merge. Do not mount Publisher work under `top-stories`. The task starts with a configured trusted lease; both current and retained modes use the same app, validate DTOs before I/O, and enforce cancellation without cloning a lifecycle. No CLI alias for old `assemble` or `restore-only` commands. | Fowler |
| M2 | Keep ordinary and recovery admission separate from rendering. Reuse owned story services, machine text cleaning, search encoder, `writeAtomically`, registered Parquet and existing UTC/ID/path schemas. Read one selected set, one named day and the existing month/lookback windows; no history crawl. Keep per-run failures, sealed health precedence, ranks, no-score, partial-day semantics and published ledger dedupe. Preserve quantization (including ties-to-even), dimensions, vector offsets, chart retention and console/inventory ordering. | Fowler, Andre |
| M3 | First candidate: named day validation and real built-site size/columns in the owned job checkout, using the existing `DIGEST_ROOT`/`STATE_ROOT` inputs for the verified candidate data. A retry reads only named assembly inputs and repeats Table D9 against the new base under the existing `assemble` retry budget. Never redo Work or replace accepted charts or fragments. Verify optional sealed corpus independently on each base; stale/invalid corpus drops without blocking the digest or being regenerated. Import the confirmed published tip for the final site build/bundle gate. | Fowler |
| M4 | Use verified attempt metadata and the bounded current archive set for recovery. Reuse native artifact utilities for named admission. Use streaming `yauzl` for the authenticated ZIP reader: enumerate and verify flat regular-file members before writing, and enforce expanded byte limits while reading. Its dependency cost is one recovery reader, not site bytes or a service. Neither raw paths nor arbitrary archive names reach shell commands. Apply Table E to normal and recovery modes without widening content permissions. | Fowler |
| M5 | Start the committed TypeScript `search-encoder` through `superviseSearchEncoder` and call `encode-search-texts` directly through one typed client in the encoder package. Take the origin from committed config; verify the owned binding, returned encoder identity, count and width. Use existing readability and token-cap settings and publish current-format vectors for fresh items in normal and recovery runs. On retry reuse saved vectors for still-admitted items; never re-encode closed days. Report ordinary service unavailability and omit only new vectors; invalid config or identity is a refusal. No Python fallback or encoder comparison prerequisite. | Fowler |
| M6 | Build one explicit `AdmittedDigestInput` value from the current or retained source before entering the producer: validated selection, authoritative shard count, completed members, accounting date, and source/producer identities. Keep archive lookup and GitHub run discovery out of the producer. Row 8 adds a third admission path to this value, not a second assembly implementation. | Fowler |
| M7 | Land the native Day and View schemas and tests before switching callers within this merge candidate. Run the same named-day gate for the initial candidate, fresh-base rebuild, recovery and backfill. Validate the output of the real `--project-day` operation without importing frontend internals into the producer. Preserve the distinction between an invalid day and a misconfigured check. Remove the Python gate and its complete models when their last full consumer moves. Transfer the necessary backfill and canary fixture day I/O to the shared native owner; keep their selection, repair and fixture behavior. Bind read-only Python tools to just the fields they consume. Update only the two ownership statements in `CLAUDE.md` section 1a; do not change `AGENTS.md`. | Fowler |

Table N - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| N1 | Call it `digest-assembly` or add separate publish/retry/recovery routes | The service owns the verified commit, not just rendering. Retry is an internal reaction to a changed base. | Multiple route contracts and recovery-specific behavior to keep aligned. | Fowler |
| N2 | Land a TypeScript listener around Python, or keep Python as the retry or recovery backend | This leaves the old producer reachable and perpetuates two implementations of one day. | Duplicate runtime setup, fixtures and failure handling on every losing push. | Fowler |
| N3 | Keep a Python encoder fallback or defer fresh vectors | The native encoder already serves the committed search model; neither a second runtime nor a planned loss of search coverage buys anything. | Duplicate runtime and recovery paths, or fresh items missing from semantic search. | Fowler |
| N4 | Keep the Python named-day gate under the new Publisher or copy its schemas | The former keeps the dependency; the latter does not preserve runtime invariants or one authority. | A permanent cross-language execution dependency or a second full contract whose drift could publish a broken day. | Fowler |

## 6. Complete native operational utilities and missing task records

### Row #5 - Complete native operational utilities and missing task records

- **Scope:** Replace the remaining optional Python commands in the publication job and fill the surrounding native task records without widening content write authority.
- **Files touched:** `.github/workflows/digest.yml`, `backend/utilities/download_digest_items.py`, `backend/utilities/run_digest_corpus.py`, `backend/utilities/review_queue.py`, `backend/utilities/digest_recovery_download.py`, `backend/utilities/digest_recovery_inputs.py`, `backend/utilities/digest_recovery_refusal.py`, `services/harvest-corpus/src/prepare-digest-corpus.ts`, `services/digest-publisher/src/build-digest-review.ts`, `services/digest-publisher/test/digest-publication.test.ts`, `services/feed-ingest-plan/scripts/finalize-run-output.ts`, `services/feed-ingest-plan/test/safe-persist-http.test.ts`, `backend/tests/workflows/test_digest_publication.py`, `docs/reference/harvest-corpus-api.md`, `docs/reference/github-actions.md`, `docs/reference/task-performance-api.md`.
- **Acceptance gates:** Local: list changed-test selection and run the corpus/digest publication behavior tests; run the normal publication job's operation chain with Python unavailable. CI: fast native package checks and full merge-candidate gates.
- **Oracle:** With authenticated saved items a valid corpus seal lands with its named operations and receipt, but a stale seal or failed review leaves exactly the same mandatory digest and has an observed terminal outcome. The publication and recovery commands start no Python. This does not measure live download provenance availability or hosted review duration.

Table O - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| O1 | Native preparation takes the same isolated authenticated artifact provenance once. Invoke `prepare-corpus-update` on its existing owned listener and reuse its seal contract; retain the exact atomic corpus admission from Row 4. Move the bounded review step as a utility. Remove now-unused Python recovery download/restore modules after their remaining corpus imports are gone. | Fowler |
| O2 | Use Table E for optional tasks and the planner's existing delivery operation, not a second planner measurement. Record delivery's terminal receipt after its batch lands. Remove Python setup from scheduled publication and recovery when the full transitive command chain passes without Python. | Fowler |

Table P - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| P1 | Make corpus preparation or review a second publisher | Neither task may decide the day, publish arbitrary files or retry the digest. | Additional write authority, a second receipt policy and a non-atomic corpus update. | Fowler |

## 7. Cut Work and Record over to native shard commands

### Row #6 - Cut Work and Record over to native shard commands

- **Scope:** Move the item producers, their finalization and direct callers to TypeScript without changing the model or the files the Publisher consumes.
- **Files touched:**
  - New: `services/digest-worker/package.json`, `services/digest-worker/tsconfig.json`, `services/digest-worker/src/run-digest-shard.ts`, `services/digest-worker/src/record-digest-shard.ts`, `services/digest-worker/test/digest-shard.test.ts`.
  - Edit/retire: `.github/workflows/digest.yml`, `.github/workflows/idhazh-pipeline-tests.yaml`, `.github/actions/prepare-work-apis/action.yml`, `packages/common-contracts/src/schemas/worker-item-output.schema.ts`, `services/feed-ingest-plan/scripts/decide-digest-labels.ts`, `services/host-probes/src/api/run-work-apis.ts`, `backend/idhazh/cli.py`, `backend/idhazh/read_selected_articles.py`, `backend/idhazh/stages/work.py`, `backend/idhazh/stages/record.py`, `backend/utilities/digest_publish.py`, `backend/utilities/pipeline_test_case.py`, `backend/utilities/memory_profiling_control.py`, `backend/utilities/start_shard_memory.py`, `backend/utilities/report_digest_prompt_budget.py`.
  - Behavior and binding: `backend/tests/pipeline/test_assembly.py`, `backend/tests/pipeline/test_desk_field.py`, `backend/tests/pipeline/test_published_charts.py`, `backend/tests/pipeline/test_work_health_payload.py`, `backend/tests/pipeline/test_work_records.py`, `backend/tests/contracts/test_selected_articles_file.py`, `services/model-guardrails/src/read-worker-item-output.ts`, `services/host-probes/test/run-work-apis.test.ts`, `services/digest-publisher/test/digest-publication.test.ts`.
  - Docs: `docs/concepts/pipeline-loop.md`, `docs/reference/github-actions.md`, `docs/reference/task-performance-api.md`, `docs/architecture/sources/item-health.md`, `docs/architecture/summarize/model-boundary.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: list changed-test selection; run the shard, Publisher handoff and changed binding tests on recorded inputs. CI: full merge-candidate gates with the same serialized worker outputs driving the Publisher. Observe the next scheduled run's model/worker readiness, `work` and `serve-summarizer` receipts and partial-item reporting.
- **Oracle:** Replay the existing valid wind-chart case, its decline case, and scorer evidence where the capped and full text differ through the real native worker code. Compare the digest model requests and stable item/health/eval IDs and fields, then move only the saved files to a fresh Publisher and verify chart bytes and references. Cancel after a sealed item to prove Record keeps it without finishing unfinished items or repeating inference. This proves the artifact/behavior boundary, not live model quality or throughput.

Table Q - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| Q1 | Build and validate the native worker artifact writers before changing any caller. Switch the digest, planted-canary and pipeline-test invocations in one merge. The trial harness can keep its independent Python config/reporting; its production-stage invocation takes the native artifact boundary. Remove the old production Work/Record commands and adapters, not Python code still serving a named independent tool. | Fowler |
| Q2 | Reuse owned llama-server, spaCy, labels and `score-faithfulness-window`. Use Row 4's native search client through the Work API composer for tags and coherence, with `classification_encoding.max_tokens` for tags and `assist.max_tokens` for coherence. Port digest request builders, truncation, same-slot summary/eligible-chart exchange, evidence/offset binding, validation/drop conditions, score windows and caps; don't substitute the standalone summary generator or document scorer. Publish already validated chart specs, not model text. Keep original input order contracts, shortest-first work and the existing service-unavailable degradation. | Andre, Fowler |
| Q3 | Save each file atomically; Record consumes only sealed members even after ordinary shard failure. Preserve exact raw identities. On an advanced base, use native delivery to retain those bytes and upsert only their authorized inventory entries against the fresh inventory; never run Work again. Keep Table D4 stable so current retained artifacts replay after Work cuts over. Move Table E4 and E6 in the same change; reuse the current Work API composer and task accounting. | Fowler, Carmack |

Table R - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| R1 | Start one HTTP worker service per shard that just drives the job, or give each artifact writer a route | The jobs already own the lifetime and call real model APIs. Record must work after that lifetime ends. | Another listener, readiness protocol and retry boundary without an independent consumer. | Fowler |
| R2 | Replace the digest model turn with the standalone summary API during this port | It does not return the same classification and same-slot chart behavior. | A separate model-quality change, its evaluations and a priced difference in runtime and visual coverage. | Andre |

## 8. Remove the daily publication veto

### Row #7 - Remove the daily publication veto

- **Scope:** Delete the count-based publication refusal shared by normal digest delivery and recovery, while preserving the checks on actual input and built output.
- **Files touched:** `backend/utilities/digest_assemble.py`, `backend/idhazh/contracts/app_config.py`, `backend/idhazh/contracts/knobs/run.py`, `config/idhazh.json`, `backend/tests/contracts/test_app_config.py`, `backend/tests/workflows/test_publication_conflict.py`, `docs/architecture/publishing/committing.md`, `docs/architecture/sources/freshness.md`, `docs/concepts/config/run-limits.md`.
- **Acceptance gates:** Local: inspect the shared changed-test selection and run the named publication-conflict and app-config cases. CI: full merge-candidate checks as selected. Do not dispatch retained recovery for an already-published edition.
- **Oracle:** Extend the existing local Git candidate test: an edition at the former 640-item daily ceiling accepts a distinct valid new item (641 against the old refusal), while the URL collision and foreign input cases continue to refuse. The dated prior config still loads without activating the retired knob; current config cannot set it. This does not prove the actual site fits, which remains the built-tree gate's job.

Table S - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| S1 | Delete the branch in `require_selected_candidate` shared by ordinary and recovery delivery. Keep the published-history check until Row 4 replaces it with D9. This is a deletion in the live Python owner, not a new Python helper or a TypeScript wrapper. | Fowler |
| S2 | Delete `run.safety_ceiling_per_day` from the current config and schema. Version the app config and remove the key on reads of older dated configs only. Keep the deadline, the actual site-size gate and every other publication refusal. | Fowler |

Table T - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| T1 | Raise the ceiling or admit only the number that fits | Count is not the constraint that fails deployment, and both choices discard completed, eligible work. | Another cap to tune plus repeat refusals or silent partial publication. | Fowler |
| T2 | Wait for the full TypeScript migration to delete the veto | The obsolete veto is active on the current release; leaving it can make another complete batch unpublishable. | Repeat unnecessary summarization and an incomplete edition until the cutover lands. | Fowler |

## 9. Run Plan, Work and publication independently

### Row #8 - Run Plan, Work and publication independently

- **Scope:** Let an operator plan, produce worker output and assemble or publish it in three Actions executions without changing which articles the artifacts authorize.
- **Files touched:**
  - New: `.github/workflows/digest-plan.yml`, `.github/workflows/digest-work.yml`, `packages/common-contracts/src/schemas/digest-stage-evidence.schema.ts`, `services/feed-ingest-plan/scripts/seal-digest-plan.ts`, `services/digest-worker/src/write-digest-work-index.ts`, `services/digest-publisher/src/resolve-digest-artifact-inputs.ts`, `services/digest-publisher/test/independent-digest-stages.test.ts`.
  - Edit: `.github/workflows/digest.yml`, `.github/workflows/digest-recovery.yml`, `packages/common-contracts/package.json`, `services/feed-ingest-plan/scripts/feed-ingest-plan-outputs.ts`, `services/digest-worker/src/run-digest-shard.ts`, `services/digest-worker/src/record-digest-shard.ts`, `services/digest-publisher/src/declare-publisher-contracts.ts`, `services/digest-publisher/src/run-digest-publisher.ts`, `services/digest-publisher/src/restore-digest-inputs.ts`, `backend/digest-publication/src/read-digest-worker-items.ts`.
  - Docs: `docs/concepts/pipeline-loop.md`, `docs/reference/github-actions.md`, `docs/reference/ci-dispatch-inputs.md`, `docs/reference/api-routing.md`, `docs/architecture/contracts/schemas.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: inspect the shared changed-test selection and run the named independent-stage test against real stage contracts, archives and local Git. CI: full merge-candidate checks as selected. Use the first ordinary dispatch as an observation, not a production-write gate.
- **Oracle:** Transfer only serialized artifacts between three isolated executions with distinct writer IDs. A matching pair produces a checked candidate with the Work census and original dispatch count, leaving the real local Git origin unchanged. Substitute a valid Plan from the same day with the same item IDs and assignments but different captured text: fail with a typed Plan mismatch before assembly or Git writes. This proves the boundary, not hosted artifact retention or availability.

Table U - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| U1 | Work names one Plan reference; the existing recovery workflow gains a separate mode naming that Plan and one Work index. Resolve only explicit references against allowed workflow/ref/attempt metadata, verify archive size/member bounds and SHA-256, and pass admitted inputs and an explicit output slot through caller-owned bindings. Admit one Work attempt; no mix across attempts, lookup by guessed name or fallback to latest. A failed shard may provide sealed partial output; missing assigned successful output is a refusal. | Fowler |
| U2 | Extend the existing `publish-digest-day` request with `source:"handoff"`, `plan`, `work`, and explicit `check-only` or `publish`. Check-only retains the verified candidate as evidence, not as write authority. A later publish consumes the same original references and validates the live base again. Use existing recovery write controls; neither the Plan nor the Work dispatch gets authority to publish a digest. | Fowler |
| U3 | The content accounting key is the selection UTC day plus the Work execution ID, so item/census rows join to the fragment and manifest. New writes carry their actual Publisher identity. Reuse native commands for Work, Record, artifact resolution and index sealing, and existing listeners for planning and publishing. Stamp new private evidence and API schemas before switching callers; trace each operation and link upstream evidence without using trace IDs as authority. | Fowler |

Table V - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| V1 | Share an Actions run ID, derive the plan from the Work archive name, or rerun planning in Work | None proves that these are the inputs the operator chose. | Undeliverable cross-run work or extra inference and a different selection. | Fowler |
| V2 | Reuse results after replanning or commit a saved check-only candidate | Matching item names do not prove matching source snapshots, and checking once does not bind a live Git base. | A separate per-item reuse contract or a separate write-authorization policy. Neither is needed to run three stages independently. | Fowler |
