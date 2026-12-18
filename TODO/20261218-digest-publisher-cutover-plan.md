# Cut over to the native Digest Publisher

**Last Updated**: 2026-12-18

**Level**: 5 - this changes who writes committed digest and worker payloads.

## 0. Operating contract

Table A - Scope and order

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Publish completed digest work through one native TypeScript service in scheduled runs, retries and recovery; scale Work to selected demand and replace its Python producers in a separate cutover. |
| A2 | Hard scope - in | Adaptive planner dispatch and native Work preflight; exact-base delivery; native publication checks; one Digest Publisher API and its caller; existing digest task-performance coverage plus missing intervals; native corpus preparation and review; native Work and Record plus their direct consumers. |
| A3 | Hard scope - out | Table B. |
| A4 | ESCALATE triggers | 1. Confirm this Level 5 design before executing it. 2. Stop before changing an existing public field, historical read rule, model, prompt, scorer policy or trusted data destination beyond Table D. 3. If preserving required outputs cannot fit the configured job/retry deadline or Pages cap, identify the measured step and price a viable change; do not skip a gate or raise a platform limit. 4. Stop if removing a Python path requires replacing a separate owner in Table B or changing `CLAUDE.md` or `AGENTS.md`. |
| A5 | Chosen strategy | Replace the publisher at its actual producer boundary with the existing native search encoder, then replace Work and Record together. Keep count-based dispatch, existing bin packing, model behavior and recorded worker handoff checks. |
| A6 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 4. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. AUTHOR-AND-STOP until the user authorizes.

Table B - What stays outside this change

| Id | What stays out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Replacing spaCy, llama-server, the shared model-server bootstrap or standalone model APIs | Work's article processing and record commands move, but the existing optional spaCy provider and shared model-server bootstrap still require Python. | For spaCy, a supported equivalent with recorded mention/sentence/span parity or a decision to remove those features. For bootstrap, reuse the native model asset/runtime owners after proving cache identity, verified readiness and cleanup for all shared callers. |
| B2 | Rewriting archived digests, planner ledgers, vector backfill, the browser model or independent trial/reporting tools | Those readers and jobs retain the same files and their own runtime requirements. Shared fixtures and gates have to keep reading their output. | A named consumer that needs a new format or runtime. Backfill, canary-day and retrieval work in the [earlier encoder plan](20261217-python-out-of-the-digest-path-plan.md) stays independent; Rows 4 and 6 replace that plan's pending Digest Publisher and Work encoder wiring. Neither row waits for a benchmark or routes through the Python encoder client. |
| B3 | A service-tree move or new scheduler; Task Performance outside the digest path | Services remain siblings of `serve-pipeline-apis`; the workflow uses its existing matrix and waiting jobs. Unrelated jobs keep their own measurement policies. | A concrete service ownership conflict, or a hosted measurement showing ready-work, not queueing or model startup, threatens the shard deadline under the configured cap. |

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
| C10 | `idhazh check-publication` and `publication_checks/` | `check-digest-day.ts` calls the actual served-day projection and named checks for the candidate | Utility. It is also needed during rebuild; the local check must not need an extra listener or trust a success response from the writer. | 3, 4 |
| C11 | `digest_publish.py measure/run fingerprint`, `digest_performance.py`, `telemetry/task_probe.py` for digest tasks | Existing machine API and native timer; Publisher and Work record verified file receipts as specified in Table E | Reuse `record-task-performance`. Timing and receipt admission are caller utilities; do not start a second recorder. | 4, 5, 6 |
| C12 | `prepare_corpus_publication.py`, `download_digest_items.py`, `run_digest_corpus.py` | Native corpus seal admission in Publisher; native `prepare-digest-corpus.ts` drives existing `prepare-corpus-update` | Reuse the harvest API. Artifact acquisition and conditional admission are utilities; harvesting must not grant Git authority. | 4, 5 |
| C13 | `review_queue.py` | `build-digest-review.ts`, called by the optional review step | Utility. It builds a bounded artifact from named inputs, not a publication decision. | 5 |
| C14 | `idhazh work`, `stages/work.py`, its prompt/labels/visual/eval code | `services/digest-worker/src/run-digest-shard.ts` and native item-processing modules used by digest, planted canaries and pipeline tests | One typed shard command. The runner already owns isolation and the model APIs; a worker listener would add another lifetime and a second job-control surface. | 6 |
| C15 | `idhazh record`, `stages/record.py`, `digest_publish.py work` | `record-digest-shard.ts` reads sealed artifacts, files Work rows and hands verified files to native delivery | Utility. Finalization must still run after Work exits or loses the model, with no inference or HTTP app dependency. | 6 |
| C16 | `memory_profiling_control.py`, `start_shard_memory.py`, `report_digest_prompt_budget.py`, digest `close-serving` | Native config/budget and recording tasks use existing `host-probes`, `task-performance`, and the same configured model server | Utilities. They observe the shard or derive its budget; the model and machine endpoints already exist. Move digest call sites, not unrelated consumers. | 6 |
| C17 | Shared `model_refs.py`, `model_runtime.py`, `prove_the_entry.py` called by the `model-server` action; the spaCy service | Retain these independent runtime owners; the native worker calls the existing services rather than replacing their engines | No new API. Model launch is shared setup; spaCy already speaks HTTP. The cost and migration condition are in B1. | - |

Table D - Producer and consumer contracts

| Id | Boundary | Contract and cutover |
| --- | --- | --- |
| D1 | Workflow job, task identity and listeners | Keep digest job ID `assemble`, display it as **Assemble and publish digest**, and retain `assemble` as its assembly Task Performance key. Its job-local publisher is `services/digest-publisher`, listener group `digest-publisher`, on loopback port `8799` after checking co-owned ports. Rename only the existing `assembly` listener group to `top-stories`: it selects leads, retains its port and route paths, and never assembles or publishes the digest. Use shared owned-child readiness, request bounds, deadlines and cleanup. Version the map and readiness together. Historical maps remain readable for unchanged groups but cannot start either new group; `assembly` is not a runtime alias. |
| D2 | Operator -> Publisher | `POST /api/<version>/publish-digest-day`. Strict union: `{source:"current", mode:"publish"}` or `{source:"retained", source_run_id, mode}`, where retained mode is `check-only` or `publish` and source ID is a positive decimal string. Trusted startup owns workspace, destination, writer identity, current selection location, planned shard count, and whether writes are allowed; validate all before serving. Admit one command per child; no caller-provided Git revision, file path, URL, permissions or retry count. Health and schema routes are `get-digest-publisher-health` and `get-digest-publisher-schema`. |
| D3 | Planner -> Work and Publisher; source attempt -> Recovery | Reuse the current `selected-articles.json` schema and item-ID/URL derivation; keep rank order, rank offset, UTC time basis and worker assignments. Use the planner's existing `dispatch_count` output for current runs. For recovery read the same latest attempt's authenticated Actions job inventory (the existing `work (N)` jobs), verify a unique contiguous zero-based matrix, and use that count, including empty trailing workers. Never infer dispatch count from present `items-*`, the largest assignment, or today's config. Validate assignments within that source matrix. |
| D4 | Work -> Publisher | Keep exact existing `items-<shard>` names and flat `.article.json`, `.summary.json`, `.health.json`, `.eval.json`, visual-decision and pipeline-input members. Keep downloads separated by shard so names cannot overwrite one another before validation. Read only paths derived from validated item IDs and the source matrix. Preserve source/URL/run/shard checks and shared-input byte agreement. Account for missing work and refuse corrupt or foreign evidence. Recovery verifies latest attempt, revision and archive digest, and refuses missing assigned successful-worker output or a nonempty selection with no retained output. Publisher does not require the future TypeScript worker. |
| D5 | Publisher -> Git and static readers | The TypeScript producer stays under `backend/`; the service owns HTTP, not a second file writer. Keep locations, fields, invariants and date stamps for `digest.json`, `run.json`, fragments, chart assets, search JSON/bin, inventory and ledger rows. Land native validation and binding tests before switching writers. Reuse Zod where it already owns a shape (for example digest content labels); for existing Pydantic-owned formats, bind required TypeScript read/write fields and vocabularies to the declared models in CI, without Python in the Publisher. Preserve historical reads and no-overwrite rules, including pre-fragment and corrected days. If a necessary format changes, declare the date-stamped contract and ship the one-time migration with its readers before the switch. |
| D6 | Publisher -> Delivery | New native closed batch: `base_commit` and named operations. Immutable write: `{kind:"add",path,source_path,sha256}`; replacement adds `{kind:"replace",baseline:{mode,oid}\|null}` with its own `path,source_path,sha256`; deletion is `{kind:"delete",path,baseline:{mode,oid}}`. Mode is `100644`; null replacement baseline requires absence. Independently derived path scopes, not the batch or artifact, authorize operations. Seal immutable content once by exact bytes; regenerate derived outputs in scratch against freshly fetched `main` on `base_moved`, using the same assembly function. Verification of a potentially landed candidate precedes a retry. |
| D7 | Publisher -> operator / logs | Strict result: `version`, `status` (`landed`, `already-on-main`, `no-changes`, `checked-only`), `date`, `source_run_id`, `source_attempt`, `source_revision`, `items_planned`, `items_published`, `items_failed`, `observed_tip` (null only for check-only), and `receipt_sha256`. Scratch receipt: `version`, `writer`, `base_commit`, sorted `{path,sha256,kind}` writes with `kind` from Table D6, and named deletion baselines; it is evidence, never authority. Typed refusal `version,status:"refused",code`; distinguish input, check, cancellation and delivery failures. Generate OpenAPI from Zod, with a declared route date independent of the schema date. Use `createCloudEvent`/`readCloudEvent`, source `/services/digest-publisher`, types `digest_publish_completed` / `digest_publish_failed`, trace context and counts/timings/codes only. No raw inputs, credentials, capabilities or vectors in events. |
| D8 | Published edition -> later attempt | A retry takes `base_moved` from Delivery, not a new HTTP route. Keep exact completed inputs, rerun selected-candidate admission, rebuild chart/index/console outputs from named inputs, and re-check the rebuilt day. Check-only runs the normal initial gates in private scratch and never pushes, including telemetry. Real recovery uses the source revision on content and the recovery identity on new writes. It does not prepare or apply corpus work. |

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
| F1 | 1 | Scale planner fan-out and count each assigned shard natively | - | A | PENDING | - | - | - |
| F2 | 2 | Commit an exact-base TypeScript batch | - | A | PENDING | - | - | - |
| F3 | 3 | Run the publication gates without Python in the build | - | A | PENDING | - | - | - |
| F4 | 4 | Cut scheduled publication and recovery over together | 1, 2, 3 | B | PENDING | - | - | - |
| F5 | 5 | Complete native operational utilities and missing task records | 4 | C | PENDING | - | - | - |
| F6 | 6 | Cut Work and Record over to native shard commands | 5 | D | PENDING | - | - | - |

## 2. Scale planner fan-out and count each assigned shard natively

### Row #1 - Scale planner fan-out and count each assigned shard natively

- **Scope:** Raise the existing demand-driven dispatch cap and use a validated TypeScript preflight before model startup.
- **Files touched:**
  - Edit: `config/feed-ingest-plan.json`, `packages/common-contracts/src/schemas/selected-article.schema.ts`, `services/feed-ingest-plan/test/partition.test.ts`, `services/feed-ingest-plan/test/feed-ingest-plan-outputs.test.ts`, `.github/workflows/digest.yml`, `backend/idhazh/cli.py`, `backend/tests/pipeline/test_assembly.py`.
  - New: `services/feed-ingest-plan/scripts/count-digest-shard.ts`.
  - Docs: `docs/architecture/sources/feed-partitioning.md`, `docs/reference/ci-dispatch-inputs.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: list the shared changed-test selection, then run `bun test test/partition.test.ts test/feed-ingest-plan-outputs.test.ts` from `services/feed-ingest-plan`; add the preflight case to the existing output test. CI: normal merge-candidate gates. Observe the next scheduled digest: report actual selected/dispatched/finished counts and the slowest shard's queue, startup, ready-work and finish times on the observed runner against the configured shard timeout.
- **Oracle:** For committed size five and cap rising from eight to sixteen: 40 selections still dispatch eight, 41 now dispatch nine, and a full 80-selection run dispatches sixteen. Lowering the configured cap to twelve yields twelve for 80 without editing code. Empty selection dispatches the minimum; assert empty shards skip startup, each selected ID belongs to exactly one emitted assignment, manual counts outside config refuse, and invalid input cannot count as empty. This proves allocation, not hosted speed, cache cost or slot availability.

Table G - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| G1 | Reuse `deriveDispatchCount`: `clamp(ceil(selected_count / shard_size), min_shards, max_shards)` after real selection. Set only `partition.max_shards` to sixteen; keep min, size and weighted bin packing. Manual override keeps the existing range/strategy checks. Replace the duplicated cap in dispatch help with a reference to config. | Carmack |
| G2 | Matrix and `max-parallel` use the planner's existing `dispatch_count`. Preserve `fail-fast: false`, missing-plan failure and cancellation behavior. Keep empty manually requested slots visible but skip model startup. The count utility parses the current selection and validates assignment/range and usable text without truncating or invoking Work. Delete `--count-items` and move its actual callers and assertions. | Fowler |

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

## 4. Run the publication gates without Python in the build

### Row #3 - Run the publication gates without Python in the build

- **Scope:** Give the native publisher the same precommit day, built-site size and published-column checks without starting Python, including from the site build itself.
- **Files touched:**
  - New: `tools/check-publication/package.json`, `tools/check-publication/tsconfig.json`, `tools/check-publication/src/check-digest-day.ts`, `tools/check-publication/src/check-built-site.ts`, `tools/check-publication/test/publication-checks.test.ts`, `packages/common-contracts/src/schemas/appearance-config.schema.ts`, `packages/common-contracts/src/schemas/digest-day.schema.ts`, `packages/common-contracts/src/schemas/digest-run-manifest.schema.ts`, `packages/common-contracts/src/schemas/digest-search-index.schema.ts`, `packages/common-contracts/src/schemas/publication-inventory.schema.ts`.
  - Edit: `packages/common-contracts/package.json`, `frontend/package.json`, `frontend/scripts/build-frame-css.mjs`, `frontend/scripts/stage-publication.mjs`, `frontend/scripts/build-state.ts`, `frontend/scripts/run-checks.ts`, `frontend/tests/appearance-config.spec.ts`, `.github/workflows/ci.yml`, `.github/workflows/backfill.yml`.
  - Contract sources/oracles: `backend/idhazh/contracts/appearance_config.py`, `backend/idhazh/publication_checks/checks/canary_quarantine.py`, `backend/idhazh/publication_checks/checks/console.py`, `backend/idhazh/publication_checks/checks/pictures.py`, `backend/idhazh/publication_checks/checks/projection.py`, `backend/idhazh/publication_checks/checks/reconciliation.py`, `backend/idhazh/publication_checks/runner.py`, `backend/idhazh/ledger/published_columns.py`, `backend/idhazh/stages/site_weight.py`, `backend/tests/pipeline/test_publication_hook.py`, `backend/tests/ledger/test_published_columns.py`, `backend/tests/test_site_weight.py`.
  - Docs: `docs/architecture/publishing/build-inventory.md`, `docs/architecture/publishing/what-stops-a-broken-day-being-published.md`, `docs/reference/site-weight.md`, `docs/how-to/run-the-gates.md`.
- **Acceptance gates:** Local: list changed-test selection; use `bun test tools/check-publication/test/publication-checks.test.ts` and the existing appearance spec. Run the ordinary build with Python unavailable and use its actual completed tree for the gate. CI: existing site and backend checks on the merge candidate.
- **Oracle:** The same tiny candidate and built inventory that pass today pass natively with unchanged CSS; one missing or orphaned chart and one wrong Parquet field each refuse their own boundary, and a built tree just beyond a test-configured cap refuses without using source-tree bytes. This does not exercise a live Pages upload.

Table K - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| K1 | Reuse the site's actual `--project-day` command over stdin; do not import frontend internals into the Publisher. Retain all named day/month gates (including canary quarantine) and distinguish projection failures from bad wiring. Check the completed build's named inventory, generated solely from this run's tree. Reuse ledger footer and field validators; keep current strict columns and the existing historical nullable-field rule. Use bound assertions for still-Python ledger formats, not a second registry. | Fowler |
| K2 | `build-frame-css.mjs` currently calls Pydantic via Python even though the build inventory doc says otherwise. Run the unchanged renderer with Bun, already used in production staging, and import the native config reader directly. Keep the existing default, invalid-value and binding cases. Switch CI and backfill site gate callers to the new checks; retire digest's old commands in Row 4, not by redirecting them. | Fowler |

Table L - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| L1 | Leave a Python validation subprocess under the Publisher or substitute source size for built size | The first leaves the runtime dependency in place; the second cannot certify what Pages deploys. | Keep installation and subprocess failure modes or lose enforcement on the actual deployment tree. | Fowler |

## 5. Cut scheduled publication and recovery over together

### Row #4 - Cut scheduled publication and recovery over together

- **Scope:** Make one native Publisher the production writer, recovery writer and retry rebuilder, including the direct switch to the existing TypeScript search encoder, then retire the matching Python paths in the same merge.
- **Files touched:**
  - New API: `services/digest-publisher/package.json`, `services/digest-publisher/tsconfig.json`, `services/digest-publisher/src/declare-publisher-contracts.ts`, `services/digest-publisher/src/serve-digest-publisher.ts`, `services/digest-publisher/src/run-digest-publisher.ts`, `services/digest-publisher/src/restore-digest-inputs.ts`, `services/digest-publisher/test/digest-publication.test.ts`.
  - New producer: `backend/digest-publication/package.json`, `backend/digest-publication/tsconfig.json`, `backend/digest-publication/src/publish-digest-day.ts`, `backend/digest-publication/src/assemble-digest-day.ts`, `backend/digest-publication/src/read-digest-worker-items.ts`, `backend/digest-publication/src/pack-digest-vectors.ts`, `backend/digest-publication/src/build-month-search-index.ts`, `backend/digest-publication/src/write-digest-charts.ts`, `backend/digest-publication/src/record-digest-inventory.ts`, `backend/digest-publication/src/record-digest-observations.ts`, `backend/digest-publication/src/project-digest-console.ts`, `backend/digest-publication/src/admit-digest-corpus.ts`, `backend/digest-publication/src/materialize-published-inputs.ts`, `packages/common-contracts/src/schemas/digest-run-fragment.schema.ts`.
  - Wiring: `.github/workflows/digest.yml`, `.github/workflows/digest-recovery.yml`, `.github/workflows/backfill.yml`, `.github/actions/prepare-story-services/action.yml`, `config/hono-server.json`, `config/push-retry.json`, `packages/common-contracts/package.json`, `services/serve-pipeline-apis/src/declare-api-identity.ts`, `services/serve-pipeline-apis/src/load-settings.ts`, `services/serve-pipeline-apis/test/listener-settings.test.ts`, `services/data-delivery/test/data-delivery-api.test.ts`, `services/top-stories/src/read-top-stories-startup.ts`, `services/top-stories/src/run-top-stories-task.ts`, `services/top-stories/src/create-top-stories-server-evidence.ts`, `services/top-stories/test/supervise-top-stories-api.test.ts`, `services/cluster-stories/src/own-story-services.ts`, `services/cluster-stories/src/request-top-stories.ts`, `services/text-encoder/package.json`, `services/text-encoder/src/request-search-vectors.ts`.
  - Retire/limit: `services/cluster-stories/src/run-digest-story-task.ts`, `backend/idhazh/stages/assemble.py`, `backend/idhazh/assemble.py`, `backend/idhazh/cli.py`, `backend/utilities/digest_publish.py`, `backend/utilities/digest_assemble.py`, `backend/utilities/digest_recover.py`, `backend/utilities/prepare_corpus_publication.py`, `backend/idhazh/stages/backfill_vectors.py`, `backend/utilities/build_canary_day.py`. Keep independent Python uses of shared projection helpers only where still called; do not keep a scheduled, retry or recovery assembly producer.
  - Behavior and binding: `backend/tests/pipeline/_builders.py`, `backend/tests/pipeline/test_assembly.py`, `backend/tests/pipeline/test_census_prefers_the_record.py`, `backend/tests/pipeline/test_published_charts.py`, `backend/tests/pipeline/test_publish_window.py`, `backend/tests/pipeline/test_recorded_inputs.py`, `backend/tests/pipeline/test_run_shards.py`, `backend/tests/pipeline/test_scorer_sampling.py`, `backend/tests/pipeline/test_top_stories_persistence.py`, `backend/tests/test_assemble_embeddings.py`, `backend/tests/test_day_census.py`, `backend/tests/test_search_index.py`, `backend/tests/workflows/test_ci_selection.py`, `backend/tests/workflows/test_digest_publication.py`, `backend/tests/workflows/test_digest_recovery.py`, `backend/tests/workflows/test_digest_recover_main.py`, `backend/tests/workflows/test_digest_recovery_refusals.py`, `backend/tests/workflows/test_publication_conflict.py`, `backend/tests/contracts/test_top_stories_binding.py`, `backend/tests/contracts/test_frontend_field_set.py`, `backend/tests/contracts/test_frontend_vocabularies.py`, `services/cluster-stories/test/publication-race.test.ts`.
  - Docs: `docs/reference/api-routing.md`, `docs/reference/serve-pipeline-apis.md`, `docs/reference/github-actions.md`, `docs/reference/repository-layout.md`, `docs/reference/task-performance-api.md`, `docs/concepts/pipeline-loop.md`, `docs/architecture/cluster-stories.md`, `docs/architecture/text-encoder.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/publishing/committing.md`, `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md`, `docs/how-to/run-the-pipeline.md`.
- **Acceptance gates:** Local: list changed-test selection; run the Publisher, existing search contract, listener/settings and delivery tests plus the named frontend binding cases. Use the existing representative browser smoke for the exact produced site. CI: full merge-candidate gates including the native Publisher, one actual built site and consumer checks. Observe the next scheduled Publisher invocation and its confirmed revision and receipts; no encoder benchmark or live write is a merge gate.
- **Oracle:** Two attempts assemble from one base using saved worker outputs, including one missing shard. The loser must adopt the winner's accepted story state from fresh `main`, preserve its sealed fragment/assets, and land one reconciled day and manifest with correct run counts. The same fixture proves the chart/index/inventory handoff: a fresh eligible item has a decodable vector at its recorded offset, a retained vector keeps its bytes, and an unavailable encoder leaves the day publishable without new vectors. A retained-source check-only call leaves the origin unchanged. This proves the persisted handoff, not hosted retry duration.

Table M - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| M1 | Introduce the contracts in Table D before the implementation, then flip callers and delete the Python dispatch in the same merge. Do not mount Publisher work under `top-stories`. The task starts with a configured trusted lease; both current and retained modes use the same app, validate DTOs before I/O, and enforce cancellation without cloning a lifecycle. No CLI alias for old `assemble` or `restore-only` commands. | Fowler |
| M2 | Keep ordinary and recovery admission separate from rendering. Reuse owned story services, machine text cleaning, search encoder, `writeAtomically`, registered Parquet and existing UTC/ID/path schemas. Read one selected set, one named day and the existing month/lookback windows; no history crawl. Keep per-run failures, sealed health precedence, ranks, no-score, partial-day semantics and published ledger dedupe. Preserve quantization (including ties-to-even), dimensions, vector offsets, chart retention and console/inventory ordering. | Fowler, Andre |
| M3 | First candidate: named day validation and real built-site size/columns in the owned job checkout, using the existing `DIGEST_ROOT`/`STATE_ROOT` inputs for the verified candidate data. The build consumes its normal named inventory; a retry materializes only the bounded assembly inputs and reruns the named-day checks under the existing `assemble` retry budget. Do not rerun inference, re-render an accepted chart, or change immutable evidence. Verify fresh-main admission and optional sealed corpus independently on each base; stale/invalid corpus drops without blocking the digest or being regenerated. Import the confirmed published tip for the existing final site build/bundle gate. | Fowler |
| M4 | Use verified attempt metadata and the bounded current archive set for recovery. Reuse native artifact utilities for named admission. Use streaming `yauzl` for the authenticated ZIP reader: enumerate and verify flat regular-file members before writing, and enforce expanded byte limits while reading. Its dependency cost is one recovery reader, not site bytes or a service. Neither raw paths nor arbitrary archive names reach shell commands. Apply Table E to normal and recovery modes without widening content permissions. | Fowler |
| M5 | Start the committed TypeScript `search-encoder` through `superviseSearchEncoder` and call `encode-search-texts` directly through one typed client in the encoder package. Take the origin from committed config; verify the owned binding, returned encoder identity, count and width. Use existing readability and token-cap settings and publish current-format vectors for fresh items in normal and recovery runs. On retry reuse sealed vectors; never re-encode closed days. Report ordinary service unavailability and omit only new vectors; invalid config or identity is a refusal. No Python fallback or encoder comparison prerequisite. | Fowler |

Table N - Rejected alternatives

| Id | Option | Why rejected | Cost to take it | Authority |
| --- | --- | --- | --- | --- |
| N1 | Call it `digest-assembly` or add separate publish/retry/recovery routes | The service owns the verified commit, not just rendering. Retry is an internal reaction to a changed base. | Multiple route contracts and recovery-specific behavior to keep aligned. | Fowler |
| N2 | Land a TypeScript listener around Python, or keep Python as the retry or recovery backend | This leaves the old producer reachable and perpetuates two implementations of one day. | Duplicate runtime setup, fixtures and failure handling on every losing push. | Fowler |
| N3 | Keep a Python encoder fallback or defer fresh vectors | The native encoder already serves the committed search model; neither a second runtime nor a planned loss of search coverage buys anything. | Duplicate runtime and recovery paths, or fresh items missing from semantic search. | Fowler |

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
