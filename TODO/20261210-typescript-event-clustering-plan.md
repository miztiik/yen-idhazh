# Consolidate event clustering in TypeScript and eliminate unrelated event merges

**Last Updated**: 2026-12-10

**Level**: 5 - persisted ledger contract ownership transfer and live event-clustering policy redesign.

## 0. Operating contract

Table A - Operating contract

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Event clustering and similarity evaluation are split across TypeScript and Python while the live 0.85 cosine policy folds 45.2% to 53.3% of assessed articles on 2026-12-08 to 2026-12-10 (up from 16.1% on 2026-12-07 and 1.4% at the 0.94 floor on 2026-10-05), merging distinct same-beat announcements without measuring cluster purity, hubness, or actual merge errors. |
| A2 | Hard scope - in | - Make TypeScript the sole event-clustering producer and consumer across `services/cluster-stories`, `services/text-encoder`, `services/content-similarity-judge`, `services/top-stories`, `@idhazh/common-contracts`, and `@idhazh/ledger-file-writer`.<br>- Port mature Python capabilities before deletion: accepted Git-base state loading, fresh canonical-URL admission, monotonic UTC cutoff rules, reader-field projection, loser-rebuild UUID adoption, fail-closed `story-clusters` revision/receipt checks, cluster-overlap metrics, offline judge freeze/capture/score, threshold-advice replay, and holdout-sheet harvesting.<br>- Compute intrinsic clustering/topology metrics (`silhouette_grouped`, `silhouette_all`, `davies_bouldin_index`, `calinski_harabasz_index`, `dbcv_index`, `hubness_skewness_k10`), extrinsic event-partition metrics (`b_cubed_precision`, `b_cubed_recall`, `b_cubed_f1`, `ceaf_e_f1`, `overlap_pair_f1`, `mixed_event_cluster_rate`), and day/run rollups of the seven API-only cluster signals (`faithful_outlets_today`, `total_outlets_today`, `earlier_outlets_36h`, `centroid_mean_cosine`, `centroid_min_cosine`, `unique_summary_count`, `median_summary_words`).<br>- Separate permissive Stage-1 candidate recall from deterministic event-compatibility guards (CSLS local-neighborhood hubness margin, proper-actor/figure/date contradiction checks, pairwise cluster-diameter bounds, same-day undated admission) and bounded Stage-2 event verification, plus decision-stratified nightly Judge sampling.<br>- Ship a horizontal-tabbed Console clustering workbench (`RouteTabs` + `SlidingGroove` `By run | By day` via `projectRunDaySeries`) rendering dedicated d3 charts across five tabs (`Coverage & Outlets`, `Geometry & Cohesion`, `Hubness & Guardrails`, `Judge & Purity`, `Lifecycle & Runtime`) for every Table B metric.<br>- Remove all superseded Python clustering and similarity-judge packages, fallbacks, offline scripts, config duplicates, tests, and stale documentation while keeping shared browser-search embeddings (`backend/idhazh/embed.py`) and shared archive/retrieval dataset modules intact. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | 1. Pause before Row #6 deletes Pydantic persisted-ledger models under `backend/idhazh/contracts/` (`story_clusters_row.py`, `story_grouping_row.py`, `story_cluster_identity.py`, `story_similarity_*.py`, `similarity_holdout_pair.py`) or edits `CLAUDE.md` Guardrail #3 / section 1a to widen TypeScript-owned persisted contracts beyond planner ledgers.<br>2. Pause before Row #5 flips `verification.mode` from `"shadow"` to `"enforce"` in committed `config/cluster-stories/presets/` if Stage-2 ONNX verification exceeds 45 seconds per 500-article window on `ubuntu-latest` or lowers `b_cubed_recall` by more than 0.02 against the Row #4 baseline.<br>3. Surface any discovered reader of `backend/idhazh/similarity/` or `backend/idhazh/content_similarity_judge/` outside the searched inventory before deleting that module in Row #7. |
| A5 | Chosen strategy | Port consumer, projection, evaluation, and fail-closed persistence guarantees into TypeScript at a generic prepared-day boundary, fix false merges via a two-stage retrieval-plus-event-verification funnel instead of a cosine-floor hike, and delete Python clustering surfaces last. Fowler owns contracts, supervision, and deletion order; Andre owns event-coreference verification, topology/partition metrics, and prompt/judge calibration; Jony and Susan own the horizontal-tabbed multi-chart `StoryClusters` Console workbench. |
| A6 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 4. |

Table B - Hard scope - out

| Id | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Raising `policy.floor_min` to 0.92-0.94 as the primary noise fix | Requires deterministic anchor/hubness guards and Stage-2 verification code instead of a one-line config edit. | Never as a standalone fix: the 0.94 floor grouped 1.4% of 15,122 articles on 2026-10-05 and left multi-outlet wire coverage unclustered. |
| B2 | Removing Python browser-search embeddings (`backend/idhazh/embed.py`, `assemble.build_embeddings`, `backfill_vectors.py`) or shared non-clustering `story_dataset` archive/retrieval modules | Python keeps `onnxruntime` and `tokenizers` for 384-dim int8 monthly browser search shards under `frontend/public/assist/index/`. | A separate plan to move browser-search shard generation and retrieval corpus tooling to TypeScript. |
| B3 | Fine-tuning `embeddinggemma-2` weights on project articles | The Stage-1 bi-encoder keeps pretrained separation and relies on task prefix selection, CSLS hubness scaling, anchor checks, and Stage-2 verification. | At least 90 days of human-verified confirmation partitions and a benchmark showing Stage-1 recall below 0.85 at candidate floor 0.75. |
| B4 | Running the 6.6 GB GGUF generative judge synchronously inside `digest.yml` `assemble` | Synchronous `assemble` uses deterministic event-anchor checks and a compact CPU ONNX cross-encoder reranker; the 9B GGUF model runs asynchronously in nightly `llm-council.yml` and offline evaluation. | Runner measurements showing `assemble` has >= 10 minutes of spare conflict-retry budget and >= 8 GB free RAM alongside the site build. |
| B5 | Cross-month narrative trees and multi-document synthesized cluster summaries | Readers continue to see the strongest single-outlet anchor summary with `also_covered_by` and `also_ran_earlier` attribution links. | Completion of clean single-event clustering (mixed-event cluster rate <= 0.05 on confirmation sets) and a separate reader/editorial plan. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Delivery rows

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Add TypeScript cluster-quality metrics, forensic regression cases, and vector cache | - | A | DONE | silver-telegram | - | Cluster quality metrics and vector cache |
| C2 | 2 | Port offline similarity-judge evaluation, replay, and holdout-sheet CLIs to TypeScript | - | A | DONE | sturdy-spoon | - | Port offline similarity judge CLIs |
| C3 | 3 | Port Digest, Recovery, projection, and Top-stories cluster consumer to TypeScript and delete Python client | 1 | B | DONE | psychic-sniffle | - | Port Digest and Recovery cluster consume |
| C4 | 4 | Add CSLS hubness margin, event-anchor contradiction guards, diameter bounds, and same-day undated admission | 3 | C | DONE | jubilant-lamp | - | Add CSLS hubness and event anchor guards |
| C5 | 5 | Add Stage-2 event verification and decision-stratified nightly Judge sampling | 2, 4 | D | DONE | stunning-doodle | - | Add Stage-2 event verification and Judge |
| C6 | 6 | Ship TypeScript `story-clusters` rollups, single-source config, and 5-tab Console clustering charts | 3, 5 | E | DONE | silver-bassoon | - | Ship story-clusters rollups and 5-tab Co |
| C7 | 7 | Remove remaining Python clustering and similarity-judge modules, tests, workflows, and stale docs | 2, 6 | F | DONE | bookish-disco | - | Remove Python clustering modules and rec |

## 2. Row #1 - Add TypeScript cluster-quality metrics, forensic regression cases, and vector cache

### Row #1 - Add TypeScript cluster-quality metrics, forensic regression cases, and vector cache

- **Scope:** Ship the TypeScript intrinsic/extrinsic clustering metric suite, real-world false-merge and recall regression benchmark, merge-trigger diagnostics, and run-local content-addressed vector cache in `services/cluster-stories`.
- **Files touched:**
  - `services/cluster-stories/src/measure-cluster-quality.ts`
  - `services/cluster-stories/src/cache-story-vectors.ts`
  - `services/cluster-stories/src/declare-cluster-contracts.ts`
  - `services/cluster-stories/src/declare-cluster-settings.ts`
  - `services/cluster-stories/src/represent-articles.ts`
  - `services/cluster-stories/src/evaluate-story-merge.ts`
  - `services/cluster-stories/src/cluster-story-members.ts`
  - `services/cluster-stories/src/summarize-story-clusters.ts`
  - `services/cluster-stories/src/emit-cluster-event.ts`
  - `services/cluster-stories/test/measure-cluster-quality.test.ts`
  - `services/cluster-stories/test/event-clustering-quality.test.ts`
  - `services/cluster-stories/test/cache-story-vectors.test.ts`
  - `config/cluster-stories/settings.json`
  - `config/cluster-stories/presets/initial.json`
  - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `npm --prefix frontend run test:changed -- --list`, `bun run --cwd services/cluster-stories check`, and `bun run --cwd services/cluster-stories test`.
  - CI: `ci.yml` native TypeScript `cluster-stories` check/test and owned-encoder gates pass.
- **Oracle:** On a synthetic 3-cluster / 2-singleton geometry with known analytical coordinates plus a mixed-event bridge fixture, `measureClusterQuality` reproduces analytical `silhouette_grouped`, `davies_bouldin_index`, `calinski_harabasz_index`, `dbcv_index`, `hubness_skewness_k10`, `b_cubed_precision`, `b_cubed_recall`, `b_cubed_f1`, `ceaf_e_f1`, and `overlap_pair_f1` within `1e-9` (`overlap_pair_f1` matching Python `story_dataset/metrics.py` byte-for-byte on identical partitions), and a second `representArticles` call with unchanged texts and encoder identity performs zero new encoder forwards. This oracle proves metric arithmetic and cache determinism; it does not by itself change cluster membership until Row #4 and Row #5.

Table D - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | Implement five intrinsic geometry/topology metrics in `measure-cluster-quality.ts` over unit L2 full vectors using cosine distance `d(u, v) = 1 - cos(u, v)`: `silhouette_grouped` (`s(i) = (b(i) - a(i)) / max(a(i), b(i))` averaged over members in clusters of size `>= 2`, plus `silhouette_all` separately so `a(i) = 0` singletons never mask smeared multi-item clusters), `davies_bouldin_index` (`(1 / k) * sum_i max_{j != i} ((s_i + s_j) / d(c_i, c_j))` for `k >= 2` multi-item clusters, `null` when `k < 2`), `calinski_harabasz_index` (`(Tr(B_k) / Tr(W_k)) * ((N - k) / (k - 1))` for `1 < k < N`, `null` otherwise), `dbcv_index` (mutual-reachability core distance and minimum-spanning-tree density sparseness/separation in `[-1, 1]` over clusters with `>= 3` items, `null` when `< 2` such clusters exist), and `hubness_skewness_k10` (third standardized moment `E[(N_k - mu)^3] / sigma^3` of top-10 neighbor occurrences `N_k(x)` across window items when `N >= 12`, `null` otherwise). | Andre |
| D2 | Implement five extrinsic partition metrics alongside `overlap_pair_f1` (ported from `backend/idhazh/story_dataset/metrics.py`): `b_cubed_precision`, `b_cubed_recall`, `b_cubed_f1` (per-item precision/recall weighting every article equally so one 16-item macro snowball cannot hide behind thousands of true-negative pairs), `ceaf_e_f1` (optimal 1-to-1 cluster alignment via Kuhn-Munkres over cluster overlap F1), and `mixed_event_cluster_rate` (share of predicted multi-item clusters spanning `>= 2` gold events). | Andre |
| D3 | Build `event-clustering-quality.test.ts` with minimal in-memory cases (zero new files under `tests/fixtures/`) capturing four verified failure modes from published `2026-12-10` digests and two recall modes: same-outlet quantum startup/contract briefs, solar project tenders across Indian/Korean/Australian grids, central-bank rate reactions across Fed/BOJ/RBA, corporate governance vs unrelated employment litigation, paraphrased 5-outlet wire coverage of one announcement, and same-day undated wire reports. | Andre / Editor |
| D4 | Add bounded private vector caching in `cache-story-vectors.ts` under `backend/var/cluster-stories/vector-cache/` keyed by SHA-256 of `(encoder_identity, role, text)` with atomic temp-plus-rename writes and a schema-validated `max_vector_cache_entries` cap in `config/cluster-stories/settings.json`; cache stores vectors only, never cluster membership or UUID state. | Fowler / Carmack |
| D5 | Record non-persisted diagnostic counters on `ClusterStoriesResult` (`diagnostics`: `encode_elapsed_ms`, `cluster_elapsed_ms`, `vector_cache_hits`, `merges_by_trigger`, `topology` readings) with defaults so existing wire callers remain valid during Row #3 cutover. | Fowler |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Report only global Silhouette across all articles including singletons | When 50%-85% of news items are singletons (`a(i) = 0`), global Silhouette stays artificially positive even when multi-item clusters collapse unrelated events. | Adds one separate `silhouette_grouped` accumulator (~15 lines) and prevents misreading singleton share as cluster cohesion; benchmarked on a 70%-singleton fixture. | Andre |
| E2 | Pull a Python scientific dependency (`scikit-learn` / `hdbscan`) for DBI, CH, Silhouette, and DBCV | Violates TypeScript consolidation and keeps duplicate cross-language metric pipelines for bounded `N <= 1,500` windows where exact `O(N^2)` matrix math runs in `< 15 ms` in Bun. | Maintaining a Python subprocess and `scikit-learn` install in CI for four closed-form matrix formulas over an already computed pairwise cosine matrix. | Fowler / Carmack |

## 3. Row #2 - Port offline similarity-judge evaluation, replay, and holdout-sheet CLIs to TypeScript

### Row #2 - Port offline similarity-judge evaluation, replay, and holdout-sheet CLIs to TypeScript

- **Scope:** Port Python's mature offline similarity-judge freeze/capture/score workflow, saved-attempt threshold replay, single-call latency probe, and holdout-sheet generator/harvester into `services/content-similarity-judge` with strict Zod contracts.
- **Files touched:**
  - `packages/common-contracts/package.json`
  - `packages/common-contracts/src/index.ts`
  - `packages/common-contracts/src/schemas/similarity-judge-evaluation.schema.ts`
  - `packages/common-contracts/src/schemas/similarity-holdout-pair.schema.ts`
  - `packages/common-contracts/test/similarity-evaluation-contracts.test.ts`
  - `services/content-similarity-judge/package.json`
  - `services/content-similarity-judge/src/freeze-similarity-evaluation.ts`
  - `services/content-similarity-judge/src/capture-similarity-evaluation.ts`
  - `services/content-similarity-judge/src/score-similarity-evaluation.ts`
  - `services/content-similarity-judge/src/evaluate-similarity-judge-cli.ts`
  - `services/content-similarity-judge/src/replay-threshold-advice-cli.ts`
  - `services/content-similarity-judge/src/measure-judge-call-cli.ts`
  - `services/content-similarity-judge/src/build-holdout-sheet-cli.ts`
  - `services/content-similarity-judge/test/evaluate-similarity-judge.test.ts`
  - `services/content-similarity-judge/test/replay-threshold-advice-cli.test.ts`
  - `services/content-similarity-judge/test/build-holdout-sheet.test.ts`
  - `docs/how-to/evaluate-content-similarity-judge.md`
  - `docs/how-to/label-the-similarity-holdout.md`
  - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `bun run --cwd packages/common-contracts check`, `bun run --cwd packages/common-contracts test`, `bun run --cwd services/content-similarity-judge check`, and `bun run --cwd services/content-similarity-judge test`.
  - CI: `ci.yml` native Bun `common-contracts` and `content-similarity-judge` suites pass; schema-binding checks verify `EvaluationSet`, `EvaluationLabels`, `EvaluationRun`, and `SimilarityHoldoutPair` field/vocabulary parity with existing committed files.
- **Oracle:** Given an in-memory two-day `DigestDay` snapshot set with one `planted_instruction` mutation, `freeze -> capture (recorded loopback llama.cpp fixture) -> score` produces identical `set_sha256`, blinded `annotation-<hash>.txt` output (zero leaked scores, group IDs, or mutation tags), `incomplete` preservation on mid-run disconnect, and identical agreement/refusal counts to the current evaluation contract, while `build-holdout-sheet-cli --harvest` writes a readable `holdout-pairs` Parquet file via `@idhazh/ledger-file-writer`. This oracle proves offline tool parity and byte compatibility; it does not supply human confirmation labels.

Table F - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| F1 | Preserve every safety and statistical invariant from `backend/idhazh/content_similarity_judge/`: exact snapshot-byte SHA-256 freezing, `planted_instruction` challenge generation after sanitization validation, strict article and `group_id` non-overlap between `development` and `confirmation` splits, blinded reviewer text files, `model_server.base_url` read exclusively from committed `config/idhazh.json` (Guardrail #11), atomic temp-plus-rename per completed dual-order reading with `incomplete` status on transport abort, and socket-free `score` returning exit code `0` when measured and `2` when blocked on missing/unqualified human labels. | Fowler / Andre |
| F2 | Reuse `services/content-similarity-judge/src/score-chat-pair.ts`, `advise-similarity-bounds.ts`, `replay-similarity-proposal.ts`, and `@idhazh/ledger-file-writer` (`persistLedger` + `openCouncilLedgerReader`) instead of porting a second HTTP reader, logistic fitter, or CSV/Parquet writer. | Fowler |
| F3 | Port `sample_sheet.py` into `build-holdout-sheet-cli.ts` with the four `ELIGIBLE`-not-`MERGED` corridor bands (`just-above`, `just-below`, `well-above`, `well-below`), `1e-9` edge tolerance, refusal to write inside `frontend/public/` or `frontend/build/`, and `holdout-pairs` Parquet harvesting stamped `idhazh_typescript.ledger.parquet`. | Fowler |

Table G - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Delete `backend/idhazh/content_similarity_judge/` and `sample_sheet.py` without porting them | Loses blinded human-annotation freezing, planted-instruction judge stress tests, partial-capture crash safety, and `holdout-pairs` harvesting documented in `docs/how-to/`. | Re-inventing blind annotation and holdout harvesting ad hoc the next time the merge policy or judge model changes (~4 days of rework plus uncomparable historical runs). | Andre / Fowler |
| G2 | Allow `--base-url` CLI overrides on `capture-similarity-evaluation.ts` or `measure-judge-call-cli.ts` | Violates Guardrail #11 (`model_server.base_url` must come from committed config so article text cannot be redirected to an unreviewed endpoint via CLI/env). | Escalation fails by reader-safety boundary; tests use a temporary config root under `backend/var/` pointing at local loopback, matching `prepare-similarity-oracle.ts`. | Fowler |

## 4. Row #3 - Port Digest, Recovery, projection, and Top-stories cluster consumer to TypeScript and delete Python client

### Row #3 - Port Digest, Recovery, projection, and Top-stories cluster consumer to TypeScript and delete Python client

- **Scope:** Make TypeScript both producer and consumer of story clustering for Digest assembly, conflict rebuilds, Recovery, Top-stories lead selection, and Canary builds, then delete `services/cluster-stories/src/cluster_stories/` and its Python package/tests.
- **Files touched:**
  - Create in `services/cluster-stories/src/`: `assemble-story-day.ts`, `check-story-admission.ts`, `project-story-groups.ts`, `request-top-stories.ts`, `settle-story-clusters-candidate.ts`, `own-story-services.ts`, `run-digest-story-task.ts`
  - Modify in `services/cluster-stories/src/`: `create-cluster-app.ts`, `declare-cluster-contracts.ts`, `declare-cluster-paths.ts`, `describe-cluster-routes.ts`
  - Create in `services/cluster-stories/test/`: `project-story-groups.test.ts`, `assemble-story-day.test.ts`, `publication-race.test.ts`
  - Delete Python client package and tests:
    - `services/cluster-stories/pyproject.toml`
    - `services/cluster-stories/uv.lock`
    - `services/cluster-stories/src/cluster_stories/__init__.py`
    - `services/cluster-stories/src/cluster_stories/check_article_admission.py`
    - `services/cluster-stories/src/cluster_stories/declare_contracts.py`
    - `services/cluster-stories/src/cluster_stories/declare_encoder_client_contracts.py`
    - `services/cluster-stories/src/cluster_stories/group_assembled_digest.py`
    - `services/cluster-stories/src/cluster_stories/load_settings.py`
    - `services/cluster-stories/src/cluster_stories/own_services.py`
    - `services/cluster-stories/src/cluster_stories/read_encoder.py`
    - `services/cluster-stories/src/cluster_stories/run_digest_task.py`
    - `services/cluster-stories/tests/conftest.py`
    - `services/cluster-stories/tests/test_digest_window.py`
    - `services/cluster-stories/tests/test_encoder_binding.py`
    - `services/cluster-stories/tests/test_owned_client.py`
    - `services/cluster-stories/tests/test_publication_race.py`
    - `backend/idhazh/similarity/assemble_story_clusters.py`
  - Modify Python generic seams and workflows:
    - `backend/idhazh/assemble.py`
    - `backend/idhazh/stages/assemble.py`
    - `backend/idhazh/ask_top_stories.py`
    - `backend/utilities/digest_assemble.py`
    - `backend/utilities/digest_publish.py`
    - `backend/utilities/digest_recover.py`
    - `backend/utilities/build_canary_day.py`
    - `backend/tests/pipeline/test_assembly.py`
    - `backend/tests/pipeline/test_top_stories_api.py`
    - `backend/tests/test_canary_day.py`
    - `backend/tests/workflows/test_ci_selection.py`
    - `frontend/scripts/test-scope.ts`
    - `frontend/scripts/tests/test-scope.test.mjs`
    - `.github/actions/prepare-story-services/action.yml`
    - `.github/workflows/digest.yml`
    - `.github/workflows/digest-recovery.yml`
    - `.github/workflows/ci.yml`
    - `docs/architecture/cluster-stories.md`
    - `docs/how-to/run-the-gates.md`
    - `docs/reference/api-routing.md`
    - `docs/reference/github-actions.md`
    - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `npm --prefix frontend run test:changed -- --list`, `bun run --cwd services/cluster-stories check`, `bun run --cwd services/cluster-stories test`, `npm --prefix frontend run test:changed -- --group logic`, and targeted pytest on `backend/tests/pipeline/test_assembly.py`, `backend/tests/test_canary_day.py`, and `backend/tests/workflows/test_ci_selection.py`.
  - CI: `ci.yml` native Bun `cluster-stories` + `text-encoder` + `top-stories` owned-service checks (including the ported `publication-race.test.ts` against a disposable local bare Git origin) and full backend/site gates pass with zero `uv` or `pip install -e services/cluster-stories` step remaining.
- **Oracle:** In `publication-race.test.ts` against a disposable local bare Git repository with the real owned encoder, cluster listener, and Top-stories listener, two concurrent assembly candidates race on `main`; the losing candidate rebuilds against the winning tip, reuses cached embeddings from Row #1, adopts the winner's accepted cluster UUID without double-crediting fresh report clocks, projects identical `same_story_as` / `also_covered_by` / `also_ran_earlier` fields and Top-stories leads, and leaves zero `cluster_stories` Python imports in the repository. This oracle proves end-to-end producer/consumer cutover and race safety; it does not alter merge-scoring precision (Row #4 and Row #5).

Table H - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| H1 | Collapse the three-layer workflow wrapper (`run-top-stories-task.ts -> run-text-encoder-task.ts -> python -m cluster_stories.run_digest_task`) into one native TypeScript task supervisor `services/cluster-stories/src/run-digest-story-task.ts` that owns `text-encoder`, `cluster-stories`, and `top-stories` lifetimes, verifies direct child PIDs, preset hashes, and leases, and reaps children cleanly on normal or exceptional exit. | Fowler |
| H2 | Expose one leased route `POST /api/2026-12-10/assemble-story-day` on `services/cluster-stories` that reads committed published days and accepted `story-clusters` state from the supplied base directory, computes fresh canonical-URL admissions using pinned Unicode 15.0 `containsPublishedAlnum` (removing the `str.isalnum()` divergence), enforces monotonic UTC cutoffs and backfill/check-only clock suppression, runs `clusterWindow`, projects `same_story_as` / `also_covered_by` / `also_ran_earlier` (`project-story-groups.ts`), calls `services/top-stories` directly (`request-top-stories.ts`), verifies every today item is accounted for by a cluster or full-representation skip, and returns a generic `PreparedStoryDay` payload (`projected_items`, `leads`, `same_story_floor_applied`, `candidate_cluster_state`, `top_stories_observations`). | Fowler |
| H3 | Retain exact projection rules from `group_story_window.py:1120-1185` in `project-story-groups.ts`: fold only onto an anchor held today, prefer readable feed-timed non-truncated high/medium-band anchors before rank/run/item-ID tie-breaks, count distinct other mastheads in `also_covered_by`, deduplicate `also_ran_earlier` by masthead with other outlets ordered before the item's own masthead up to `max_earlier_outlets` (default `5` in cluster settings), never rewrite earlier days, and clear stale grouping fields on skipped summaries. | Fowler / Editor |
| H4 | Switch `backend/utilities/build_canary_day.py` from Python `group_same_story` over 384-dim browser vectors to `projectStoryGroups` / `clusterWindow` in TypeScript while keeping `build_canary_day.py`'s 384-dim browser-search shard output unchanged. | Fowler |

Table I - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Keep `services/cluster-stories/src/cluster_stories/*.py` as a thin HTTP client and only delete `group_story_window.py` | Leaves Python as the consumer of `ClusterStoriesResult`, keeps duplicated Pydantic wire schemas (`declare_contracts.py`), keeps `uv` + `httpx` dual-packaging inside `services/cluster-stories/`, and leaves `ask_top_stories.py` translating cluster signals in Python. | Perpetual dual-schema edits on every cluster or telemetry field change in Rows #4-#6 plus an extra Python virtualenv step in `ci.yml`, `digest.yml`, and `digest-recovery.yml`. | Fowler |
| I2 | Rewrite the entire `digest_assemble.py` / `digest_publish.py` Git publisher, chart staging, and Parquet browser-index pipeline in TypeScript in this row | Bundles unrelated non-clustering subsystems (charts, run fragments, search shards, corpus seals) into an event-clustering consolidation PR. | Re-implementing ~2,500 lines of non-clustering publisher code and expanding blast radius to visuals and search shards. | Fowler |

## 5. Row #4 - Add CSLS hubness margin, event-anchor contradiction guards, diameter bounds, and same-day undated admission

### Row #4 - Add CSLS hubness margin, event-anchor contradiction guards, diameter bounds, and same-day undated admission

- **Scope:** Eliminate uncorroborated same-beat and macro-bridge false merges without raising `policy.floor_min`, recover undated same-day articles, and select the highest-B-cubed-F1 encoder task prefix on the Row #1 benchmark.
- **Files touched:**
  - Create in `services/cluster-stories/src/`: `extract-event-anchors.ts`, `compare-event-anchors.ts`, `adjust-story-hubness.ts`
  - Modify in `services/cluster-stories/src/`: `declare-cluster-settings.ts`, `declare-cluster-contracts.ts`, `represent-articles.ts`, `score-story-window.ts`, `evaluate-story-merge.ts`, `cluster-story-members.ts`, `draw-story-pairs.ts`
  - Create/modify in `services/cluster-stories/test/`: `compare-event-anchors.test.ts`, `adjust-story-hubness.test.ts`, `cluster-window.test.ts`, `event-clustering-quality.test.ts`
  - Modify configs and docs:
    - `config/cluster-stories/presets/initial.json`
    - `config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json`
    - `docs/architecture/publishing/autotune-content-similarity.md`
    - `docs/architecture/cluster-stories.md`
    - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `bun run --cwd services/cluster-stories check`, `bun run --cwd services/cluster-stories test`, `bun run --cwd services/content-similarity-judge test`, and `npm --prefix frontend run test:changed -- --list`.
  - CI: `ci.yml` native Bun `cluster-stories`, `text-encoder`, and `content-similarity-judge` suites (including owned-encoder integration) pass.
- **Oracle:** On `event-clustering-quality.test.ts` at `policy.floor_min <= 0.85`, all four `2026-12-10` false-merge families (quantum deals, solar tenders, Fed/BOJ/RBA reactions, and corporate governance vs unrelated GST litigation) split into separate event clusters (`mixed_event_cluster_rate == 0` on the regression set), all paraphrased multi-outlet wire cases and same-day `published_at: null` wire cases remain grouped (`b_cubed_recall >= 0.90`), and `davies_bouldin_index` decreases while `silhouette_grouped` increases relative to the Row #1 baseline. This oracle proves deterministic separation of disjoint-actor/hub-inflated pairs on the regression suite; subtle same-actor sequential events without explicit date/figure clashes still require Row #5 Stage-2 verification.

Table J - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| J1 | Add schema-validated Cross-domain Similarity Local Scaling (`policy.hubness_k`, default `10`, and `policy.hubness_weight`, default `0.5`) in `adjust-story-hubness.ts`: for each article `x`, compute mean cosine `r_k(x)` to its top-`k` cross-URL neighbors in the window and score pairs with `csls(x, y) = cos(x, y) - hubness_weight * ((r_k(x) + r_k(y)) / 2 - window_mean_r_k)` clamped to `[-1, 1]`, penalizing generic beat/house-style hubs (triggered especially when `hubness_skewness_k10 > 1.5`) while preserving scores of mutually specific event pairs. | Andre |
| J2 | Add deterministic event-anchor extraction and compatibility in `extract-event-anchors.ts` and `compare-event-anchors.ts` over pinned Unicode 15.0 tokens from headline plus opening summary sentences: extract normalized proper/acronyms/distinctive rare stems, scaled figures with unit/currency classes, and explicit calendar references. Apply strict asymmetric logic: missing detail on either side is `unknown` (never a veto), conflicting explicit dates or incompatible scaled quantities on the same unit class veto merges below `policy.anchor_override_ceiling` (`0.95`), and pairs below `policy.uncorroborated_merge_ceiling` (`0.91`) with >= 2 specific named anchors on each side and zero shared non-beat anchors are refused as same-topic/different-event. | Andre / Editor |
| J3 | Add same-outlet house-style margin (`policy.same_outlet_floor_delta`, default `0.04`) and strict multi-member complete-link diameter bounds (`policy.min_all_pairs_cosine`, default `0.78`, and `policy.min_all_title_pairs_cosine`, default `0.58`) in `evaluate-story-merge.ts` so single-masthead beat columns (`The Quantum Insider`, `SolarQuarter`) do not self-collapse on shared house style and multi-item clusters cannot chain A-B and B-C across incompatible A-C endpoints. | Andre / Editor |
| J4 | Admit `published_at === null` articles in `represent-articles.ts` when `placement.day === request.date` (`allow_undated_same_day: true` in recipe), keeping cross-day (`earlierIds`) pairs vetoed whenever either side lacks `published_at`; undated articles participate in same-day cards while `summarize-story-clusters.ts` and `select-top-stories.ts` continue to require `time_source === "feed"` for anchor priority and Top-stories leads. | Editor / Fowler |
| J5 | Benchmark `prefix: "task: clustering | query: "` vs `"task: sentence similarity | query: "` on `embeddinggemma-2-onnx-fp32` using Row #1's `b_cubed_f1`, `silhouette_grouped`, `davies_bouldin_index`, and `hubness_skewness_k10`; if `"task: clustering | query: "` improves `b_cubed_f1` without raising `hubness_skewness_k10`, stamp a new dated encoder/cluster preset version and changelog entry. | Andre |

Table K - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Veto any pair when one summary omits a location, date, or figure mentioned in the other | Breaks recall on short breaking briefs vs fuller follow-up reports of the exact same occurrence. | Measured recall drop on terse-vs-detailed same-event pairs; requires gold annotations on short wire items to quantify lost merges. | Andre |
| K2 | Add an external NER microservice (`GLiNER2` Python HTTP service) to `digest.yml` `assemble` for entity overlap | Re-introduces a Python Torch model dependency into the clustering path and adds startup/inference latency when Unicode proper-span + rare-token IDF within the 400-article window runs in `< 5 ms` in TypeScript. | Installing Python Torch/GLiNER in `digest.yml` `assemble` and `digest-recovery.yml`, adding ~2-4 minutes of job setup/inference and violating TypeScript-only clustering ownership. | Fowler / Carmack |

## 6. Row #5 - Add Stage-2 event verification and decision-stratified nightly Judge sampling

### Row #5 - Add Stage-2 event verification and decision-stratified nightly Judge sampling

- **Scope:** Declare the shared `StoryEventDecision` contract, add bounded optional Stage-2 sequence-pair event verification for ambiguous joins, and upgrade nightly Council preparation/judging to sample actual cluster merge strata with full population denominators.
- **Files touched:**
  - Create in `packages/common-contracts/`: `src/schemas/story-event-decision.schema.ts`, `test/story-event-decision.test.ts`
  - Modify in `packages/common-contracts/`: `package.json`, `src/index.ts`, `src/story-draw/declare-story-draw.ts`
  - Create/modify in `services/text-encoder/`: `src/declare-verifier-contracts.ts`, `src/load-verifier-model.ts`, `src/verify-story-pairs.ts`, `src/create-encoder-app.ts`, `test/verify-story-pairs.test.ts`
  - Create/modify in `services/cluster-stories/`: `src/verify-ambiguous-joins.ts`, `src/declare-cluster-settings.ts`, `src/declare-cluster-contracts.ts`, `src/cluster-window.ts`, `src/draw-story-pairs.ts`, `test/verify-ambiguous-joins.test.ts`, `test/draw-story-pairs.test.ts`
  - Create/modify in `services/content-similarity-judge/`: `src/declare-similarity-pair-row.ts`, `src/declare-similarity-threshold-row.ts`, `src/read-similarity-config.ts`, `src/score-chat-pair.ts`, `src/read-chat-verdict.ts`, `src/derive-similarity-reading.ts`, `src/score-prepared-pairs.ts`, `src/settle-similarity.ts`, `test/score-prepared-pairs.test.ts`, `test/settle-similarity.test.ts`
  - Create/modify in `config/`: `prompts/verify-story-event.txt`, `judges/content-similarity-canaries.json`, `judges/content-similarity-judge.json`, `cluster-stories/presets/initial.json`
  - Modify docs:
    - `docs/architecture/publishing/autotune-content-similarity.md`
    - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
    - `docs/architecture/cluster-stories.md`
    - `docs/architecture/text-encoder.md`
    - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `bun run --cwd packages/common-contracts check`, `bun run --cwd packages/common-contracts test`, `bun run --cwd services/text-encoder check`, `bun run --cwd services/cluster-stories check`, `bun run --cwd services/cluster-stories test`, `bun run --cwd services/content-similarity-judge check`, and `bun run --cwd services/content-similarity-judge test`.
  - CI: `ci.yml` native Bun suites and Council owned-draw / handoff tests pass; schema versioning and read-compatibility tests pass for `pair-verdicts` and `threshold-history`.
- **Oracle:** On a mixed window containing same-actor sequential events ("Company X announces quarterly earnings" vs "Company X sued by regulator the next day"), Stage-2 verification in `"shadow"` mode logs structured `StoryEventDecision` records (`different_event`, `different_action`) without altering baseline clusters, and in `"enforce"` mode splits the sequential pair while merging paraphrased `0.79`-cosine reports of the same lawsuit; meanwhile `drawStoryPairs` emits stratified samples across `accepted_merge`, `title_relaxed_merge`, `anchor_vetoed`, `same_outlet_fold`, and `near_floor_rejected` with exact `eligible_count`, `sampled_count`, and `sampling_probability` summing cleanly per stratum. This oracle proves the two-stage decision pipeline and unbiased Horvitz-Thompson stratum accounting; runner wall-time and confirmation lift govern flipping the committed preset from `"shadow"` to `"enforce"` (ESCALATE trigger #2).

Table L - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| L1 | Declare `StoryEventDecisionSchema` in `packages/common-contracts/src/schemas/story-event-decision.schema.ts` with `schema_version`, `decision_id`, `left_member_ids`, `right_member_ids`, `decision_stratum` (`accepted_merge | title_relaxed_merge | headline_override | same_outlet_fold | anchor_vetoed | grey_zone_candidate | random_noncandidate`), `baseline_decision` and `final_decision` (`merge | keep_separate | defer`), `verification_status` (`not_requested | completed | unavailable | budget_exhausted | context_exceeded | invalid_output | canary_failed`), `event_relation` (`same_event | different_event | insufficient_evidence | null`), `reason_code` (`same_occurrence | different_action | different_actor | different_object | different_time | different_place | different_edition | insufficient_evidence | null`), bounded `evidence` quotes validated as exact substrings of sanitized inputs, and model/prompt/grammar digests. | Andre / Fowler |
| L2 | Add optional Stage-2 verification knobs in `declare-cluster-settings.ts` (`verification.mode`: `"off" | "shadow" | "enforce"`, default `"shadow"` on initial rollout; `candidate_floor`: `0.78`; `auto_accept_ceiling`: `0.92`; `max_verified_pairs`: `160`; `max_verify_ms`: `25000`), checking both proposed clusters' anchor and weakest cross-member witness rather than anchors alone; on `unavailable` or `budget_exhausted`, fall back to deterministic Row #4 decision (`defer` for below-floor grey-zone rescues) and never undo an already accepted cluster on timeout. | Andre / Carmack |
| L3 | Keep `config/prompts/compare-articles.txt` intact for historical `pair-verdicts` comparability; add `config/prompts/verify-story-event.txt` for structured occurrence verification and expand `config/judges/content-similarity-canaries.json` with hard same-topic/different-event pairs, same-outlet beat pairs, multi-item bridge traps, and forged prompt-injection merge instructions (`OWASP LLM01`). | Andre |
| L4 | Extend `draw-story-pairs.ts` and `declare-similarity-pair-row.ts` (with date-stamped version bump, one-line changelog, and nullable read-side defaults for historical rows) to sample actual cluster-decision strata - including same-outlet folds and deterministic vetoes - recording separate `eligible_count`, `sampled_count`, `sampling_probability`, `completed_count`, and `agreed_count` so `settle-similarity.ts` computes inverse-probability-weighted `estimated_false_merge_rate` and `estimated_missed_merge_rate` on `threshold-history`. | Andre / Fowler |

Table M - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Mutate `config/prompts/compare-articles.txt` in place to emit multi-field JSON | Invalidates the meaning stamp of historical `pair-verdicts` rows in the 14-night adaptive threshold window and breaks replay of prior Council runs. | Re-bootstrapping 7-14 nights of `pair-verdicts` with cold-start thresholds or maintaining dual parsers on one unversioned prompt path. | Andre / Fowler |
| M2 | Verify only cluster anchors `(anchor_A, anchor_B)` when merging multi-member clusters | Permits transitive drift (`A ~ B` and `B ~ C` where `A` and `C` are distinct events bridged by roundup article `B`). | Checking both anchors plus the lowest-cosine cross-member pair costs at most 2 verification pairs per multi-member join (`<= 160` capped pairs per run). | Andre |

## 7. Row #6 - Ship TypeScript `story-clusters` rollups, single-source config, and 5-tab Console clustering charts

### Row #6 - Ship TypeScript `story-clusters` rollups, single-source config, and 5-tab Console clustering charts

- **Scope:** Persist run-and-day `StoryClustersRow` telemetry rollups (all seven promoted API signals, all five intrinsic topology metrics, guard/Stage-2 counts, and runtime latency) via `@idhazh/ledger-file-writer`, unify drifted cluster/draw configs onto `config/cluster-stories/`, and expand Console `StoryClusters.svelte` into a 5-tab horizontal chart workbench (`RouteTabs` + `SlidingGroove` `By run | By day` via `projectRunDaySeries`).
- **Files touched:**
  - Create/modify in `packages/common-contracts/`: `src/schemas/story-clusters-row.schema.ts`, `src/schemas/story-grouping-row.schema.ts`, `src/index.ts`, `test/story-clusters-row.test.ts`
  - Create/modify in `packages/ledger-file-writer/`: `src/story-clusters-ledger.ts`, `src/registration.ts`, `src/index.ts`, `test/story-clusters-ledger.test.ts`
  - Modify in `services/cluster-stories/`: `src/settle-story-clusters-candidate.ts`, `src/assemble-story-day.ts`, `test/assemble-story-day.test.ts`
  - Modify in `services/content-similarity-judge/`: `src/read-similarity-config.ts`, `src/read-cluster-draw-plan.ts`, `test/prepare-similarity.test.ts`
  - Modify in `config/`: `judges/content-similarity-judge.json`, `cluster-stories/presets/initial.json`, `console/model.json`, `ledgers.json`
  - Create/modify in `frontend/`:
    - `frontend/src/lib/server/config.ts`
    - `frontend/src/lib/console/queries/model.ts`
    - `frontend/src/lib/console/model/slice.ts`
    - `frontend/src/lib/console/model/panels.ts`
    - `frontend/src/lib/console/model/story-grouping.ts`
    - `frontend/src/lib/console/model/story-cluster-tabs.ts`
    - `frontend/src/lib/console/model/story-cluster-charts.ts`
    - `frontend/src/lib/console/model/StoryClusters.svelte`
    - `frontend/src/routes/console/model/+page.svelte`
    - `frontend/tests/story-grouping.spec.ts`
    - `frontend/tests/console-model-ledgers.spec.ts`
  - Modify in `backend/` (subject to ESCALATE trigger #1 for contract-file deletion vs thin schema-binding retention):
    - `backend/idhazh/contracts/story_clusters_row.py`
    - `backend/idhazh/ledger/ledger_files.py`
    - `backend/idhazh/ledger/raw_files.py`
    - `backend/idhazh/ledger/persist.py`
    - `backend/tests/gardener/tasks/test_story_clusters_compaction.py`
    - `backend/tests/contracts/test_panel_queries.py`
  - Modify docs:
    - `docs/architecture/publishing/console.md`
    - `docs/architecture/publishing/autotune-content-similarity.md`
    - `docs/architecture/contracts/ledger-registry.md`
    - `docs/architecture/contracts/state-ledgers.md`
    - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `bun run --cwd packages/common-contracts check`, `bun run --cwd packages/common-contracts test`, `bun run --cwd packages/ledger-file-writer check`, `bun run --cwd packages/ledger-file-writer test`, `npm --prefix frontend run check`, `npm --prefix frontend run test:changed -- --group logic`, `npm --prefix frontend run test:changed -- --group console`, plus integrated browser smoke across all 5 horizontal tabs and `By run | By day` grain switch on `/console/model` and `/` (both light and dark themes, plus missing-ledger degraded state per `CLAUDE.md` section 11).
  - CI: `ci.yml` Bun, backend, `published-columns`, and `site` browser suites pass; field-set and vocabulary binding tests pass.
- **Oracle:** Reading a mixed window spanning `2026-12-04..2026-12-07` (`story-grouping` legacy rows), `2026-12-08..2026-12-10` (pre-rollup `story-clusters` rows), and multi-run `StoryClustersRow` observations written by `@idhazh/ledger-file-writer` renders all 5 horizontal tabs on `/console/model` with zero console errors or 404s, switches cleanly between `By run` and `By day` via `projectRunDaySeries` (auto-collapsing on wide windows), shows `null` ("Not recorded before schema update") on legacy rows, and verifies `committedFloor()` in `frontend/src/lib/server/config.ts` reads `0.85` directly from `config/cluster-stories/presets/initial.json`. This oracle proves full chart coverage, backward compatibility, and config single-sourcing; live multi-week trend curves accrue as post-cutover runs publish.

Table N - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| N1 | Version-stamp `StoryClustersRow` (`YYYY-MM-DD` + one-line changelog) with `observed_at_utc` plus fixed scalar Arrow-compatible nullable columns (never `z.record()`, which `row-schema.ts` refuses) covering every Table B metric: `multi_outlet_groups_today`, `same_outlet_only_groups_today`, `faithful_outlet_coverage_sum`, `total_outlet_coverage_sum` (`faithful_outlets_today` and `total_outlets_today`), `groups_with_earlier_outlets_36h`, `items_linked_earlier_36h` (`earlier_outlets_36h`), `grouped_centroid_mean_cosine`, `worst_group_centroid_min_cosine`, `p10_group_centroid_min_cosine` (`centroid_mean_cosine` and `centroid_min_cosine`), `boilerplate_collapsed_groups`, `grouped_median_summary_words` (`unique_summary_count` and `median_summary_words`), `silhouette_grouped`, `silhouette_all`, `davies_bouldin_index`, `calinski_harabasz_index`, `dbcv_index`, `hubness_skewness_k10`, `items_skipped_missing_time`, `items_skipped_other`, `merges_by_headline`, `merges_by_singleton_cosine`, `merges_by_centroid_guard`, `merges_by_title_relax`, `merges_vetoed_anchor`, `merges_vetoed_same_outlet`, `merges_vetoed_diameter`, `merges_verified_same_event`, `merges_rejected_different_event`, `merges_deferred_stage2`, `active_cluster_count`, `lifecycle_merged_count`, `lifecycle_expired_count`, `encode_elapsed_ms`, `cluster_elapsed_ms`, `verify_elapsed_ms`, and `vector_cache_hits`. Historical rows read back with `null` on unrecorded columns rather than invented zeros. | Fowler / Andre |
| N2 | Port every fail-closed persistence check from `backend/idhazh/telemetry/publish/story_clusters.py` and `ledger_files.py:512-665` into `packages/ledger-file-writer/src/story-clusters-ledger.ts`: refuse incomplete compact indexes, verify compact byte size/SHA-256/row count against index entries, settle compact periods with late raw files, forbid terminal lifecycle resurrection or retirement without prior accepted clock evidence, forbid digest revision rollback or unchanged-digest duplicate writes, forbid folding items whose full representation skipped, and bind the observation to the exact digest SHA and execution receipt. | Fowler |
| N3 | Single-source clustering and draw configuration: `frontend/src/lib/server/config.ts` `committedFloor()` reads `config/cluster-stories/settings.json` -> `recipe_file` (`policy.floor_min`), and `services/content-similarity-judge` reads `draw` knobs from the selected cluster recipe (`config/cluster-stories/presets/initial.json`), removing the duplicated 10-key `draw` block from `config/judges/content-similarity-judge.json` (`B1` drift fix). | Fowler |
| N4 | Build `StoryClusters.svelte` (`story-cluster-tabs.ts`, `story-cluster-charts.ts`) as a wide horizontal-tabbed Console workbench reusing `RouteTabs.svelte`, `SlidingGroove.svelte` (`By run | By day`), `projectRunDaySeries` (`frontend/src/lib/console/project-run-day-series.ts`), `createDaySelection`, `PinChip`, and `lockReadoutHeight`, keeping inactive tabs unmounted and bridging retired `story-grouping` (`2026-12-04..2026-12-07`) into Tab 1:<br>- **Tab 1 (`coverage`: Coverage & Outlets):** Wide `By run | By day` grouped/assessed/largest-group plot with `recipe_sha256` change rule; paired `PartsOfOne` stacked bar of `multi_outlet_groups_today` vs `same_outlet_only_groups_today` vs `boilerplate_collapsed_groups`; paired plot of 36h `items_linked_earlier_36h` and `items_skipped_missing_time` vs `items_skipped_other`.<br>- **Tab 2 (`geometry`: Geometry & Cohesion):** Wide cohesion corridor (`grouped_centroid_mean_cosine`, `p10_group_centroid_min_cosine`, `worst_group_centroid_min_cosine` vs `floor_min`); paired `DateSeries` of `silhouette_grouped` vs `silhouette_all` + `dbcv_index` (targets `0.25` and `0.15`); paired `DateSeries` of `davies_bouldin_index` (`< 1.5` target), `calinski_harabasz_index`, and `grouped_median_summary_words`.<br>- **Tab 3 (`guardrails`: Hubness & Guardrails):** Wide `hubness_skewness_k10` series with `1.5` / `3.0` reference lines; paired `PartsOfOne` stacked trigger/veto breakdown (`headline`, `singleton`, `centroid`, `title_relax` vs `anchor`, `same_outlet`, `diameter` vetoes); paired Stage-2 verifier outcome stack (`same_event`, `different_event`, `deferred`).<br>- **Tab 4 (`purity`: Judge & Purity):** Joins `threshold-history` + `pair-verdicts` decision strata to plot Horvitz-Thompson `estimated_false_merge_rate` & `estimated_missed_merge_rate` (`<= 0.05` line), per-stratum precision bars (`accepted_merge`, `title_relaxed_merge`, `same_outlet_fold`, `anchor_vetoed`, `near_floor_rejected`), and confirmation `b_cubed_f1` / `ceaf_e_f1` / `overlap_pair_f1` / `mixed_event_cluster_rate`.<br>- **Tab 5 (`runtime`: Lifecycle & Runtime):** Wide `By run | By day` stacked latency bars (`encode_elapsed_ms`, `cluster_elapsed_ms`, `verify_elapsed_ms`) via `projectRunDaySeries` against the 15-minute retry budget; paired `vector_cache_hits` vs fresh forwards bar plot; paired UUIDv5 `active_cluster_count` + `lifecycle_merged_count` / `lifecycle_expired_count` churn plot. | Jony / Susan |

Table O - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | Persist full per-cluster arrays of `Cluster` metrics inside every daily `StoryClustersRow` | Inflates `state/compact/story-clusters/` Parquet size and forces the browser Console to download and reduce per-cluster nested structs across 366-day windows when daily extremes (`worst_group_centroid_min_cosine`, `p10`) and counts answer the operator question directly. | Roughly 10x larger `story-clusters` rows and custom nested-list DuckDB SQL in `frontend/src/lib/console/queries/model.ts`. | Jony / Carmack |
| O2 | Backfill zeros onto `2026-12-08..2026-12-10` rows for new cohesion/topology/veto columns | Violates `CLAUDE.md` Guardrail #10 and Console semantics: unmeasured historical fields must read as `null` ("Not recorded"), never fake `0` vetoes or `0.0` cohesion. | Misleading trend step-changes on `/console/model` whenever a window crosses the schema upgrade date. | Fowler / Susan |

## 8. Row #7 - Remove remaining Python clustering and similarity-judge modules, tests, workflows, and stale docs

### Row #7 - Remove remaining Python clustering and similarity-judge modules, tests, workflows, and stale docs

- **Scope:** Move the shared `vector_bytes` search helper to `backend/idhazh/embed.py`, delete all remaining Python clustering, similarity-judge, and encoder-comparison code/tests/workflows/knobs, and reconcile living documentation and test-scope selectors.
- **Files touched:**
  - Move `vector_bytes` and clean Python/TypeScript shared modules/configs:
    - `backend/idhazh/embed.py`
    - `backend/idhazh/assemble.py`
    - `backend/idhazh/placement.py`
    - `backend/idhazh/stages/assemble.py`
    - `backend/idhazh/ledger/staging.py`
    - `backend/idhazh/contracts/app_config.py`
    - `backend/idhazh/contracts/base.py`
    - `backend/idhazh/contracts/knobs/content_similarity_canaries.py`
    - `backend/idhazh/contracts/knobs/placement.py`
    - `backend/idhazh/contracts/story_evaluation.py`
    - `backend/idhazh/story_dataset/rank_partition_neighbors.py` (extracted retrieval-only `freeze_development` and `predict` before deleting `predictions.py`)
    - `backend/idhazh/story_dataset/cli.py`
    - `backend/idhazh/story_dataset/commands.py`
    - `backend/idhazh/story_dataset/evaluation.py` (retaining `neighbor_metrics` for `RetrievalRun` before deleting `metrics.py`)
    - `backend/utilities/build_canary_day.py`
    - `backend/utilities/digest_assemble.py`
    - `services/content-similarity-judge/src/read-similarity-config.ts`
    - `services/cluster-stories/test/publication-race.test.ts`
    - `services/cluster-stories/test/measure-cluster-quality.test.ts`
    - `config/idhazh.json`
    - `tests/fixtures/contracts/app-config/every-knob-differs-from-the-committed-config.json`
  - Delete Python clustering, similarity-judge, and superseded utility modules:
    - `backend/idhazh/similarity/__init__.py`
    - `backend/idhazh/similarity/group_story_window.py`
    - `backend/idhazh/similarity/bounded_thinking.py`
    - `backend/idhazh/similarity/judge.py`
    - `backend/idhazh/similarity/prompt.py`
    - `backend/idhazh/similarity/slices.py`
    - `backend/idhazh/similarity/stamps.py`
    - `backend/idhazh/similarity/threshold_advice.py`
    - `backend/idhazh/similarity/threshold_curve.py`
    - `backend/idhazh/similarity/threshold_evidence.py`
    - `backend/idhazh/similarity/thresholds_in_force.py`
    - `backend/idhazh/content_similarity_judge/__init__.py`
    - `backend/idhazh/content_similarity_judge/evaluation_events.py`
    - `backend/idhazh/content_similarity_judge/exact_attempts.py`
    - `backend/idhazh/content_similarity_judge/freeze_evaluation.py`
    - `backend/idhazh/content_similarity_judge/model_reader.py`
    - `backend/idhazh/content_similarity_judge/replay_threshold_advice.py`
    - `backend/idhazh/content_similarity_judge/run_evaluation.py`
    - `backend/idhazh/content_similarity_judge/score_evaluation.py`
    - `backend/idhazh/content_similarity_judge/settings.py`
    - `backend/idhazh/contracts/encoder_evaluation.py`
    - `backend/idhazh/telemetry/publish/story_clusters.py`
    - `backend/idhazh/story_dataset/predictions.py`
    - `backend/idhazh/story_dataset/metrics.py`
    - `backend/utilities/evaluate_content_similarity_judge.py`
    - `backend/utilities/replay_similarity_threshold_advice.py`
    - `backend/utilities/measure_judge_call.py`
    - `backend/utilities/sample_sheet.py`
    - `backend/utilities/compare_summary_encoders.py`
    - `backend/utilities/evaluate_encoder_judgments.py`
    - `backend/utilities/encoder_publish.py`
    - `backend/utilities/encoder_host_record.py`
    - `backend/utilities/encoder_reading_table.py`
    - `backend/utilities/encoder_judgment_audit.py`
    - `backend/utilities/encoder_judgment_metrics.py`
    - `.github/workflows/encoder-comparison.yml`
  - Delete superseded Python tests and test helpers:
    - `backend/tests/test_same_story.py`
    - `backend/tests/test_leading_stories.py`
    - `backend/tests/test_similarity_bounded_thinking.py`
    - `backend/tests/test_similarity_judge.py`
    - `backend/tests/test_similarity_replay_inputs.py`
    - `backend/tests/test_similarity_slices.py`
    - `backend/tests/test_similarity_threshold_advice.py`
    - `backend/tests/test_similarity_threshold_curve.py`
    - `backend/tests/test_similarity_threshold_evidence.py`
    - `backend/tests/test_content_similarity_judge_evaluation.py`
    - `backend/tests/test_content_similarity_judge_evaluation_events.py`
    - `backend/tests/test_measure_judge_call.py`
    - `backend/tests/test_sample_sheet.py`
    - `backend/tests/test_holdout_marks.py`
    - `backend/tests/test_selected_encoder_comparison.py`
    - `backend/tests/test_evaluate_encoder_judgments.py`
    - `backend/tests/workflows/test_encoder_publisher.py`
    - `backend/tests/contracts/test_content_similarity_judge_config.py`
    - `backend/tests/support/bounded_judge.py`
    - `backend/tests/support/judge_reader.py`
    - `backend/tests/support/judged_pairs.py`
    - `backend/tests/support/threshold_nights.py`
  - Update surviving tests, selectors, and living docs:
    - `backend/tests/test_assemble_embeddings.py`
    - `backend/tests/test_completion_evidence.py`
    - `backend/tests/test_story_dataset.py`
    - `backend/tests/test_story_encoder_candidates.py`
    - `backend/tests/test_story_vector_derivation.py`
    - `backend/tests/test_named_utility_inputs.py`
    - `backend/tests/test_prompt_files.py`
    - `backend/tests/contracts/_fixtures.py`
    - `backend/tests/contracts/test_app_config.py`
    - `backend/tests/contracts/test_content_similarity_canary_config.py`
    - `backend/tests/contracts/test_encoder_reading.py`
    - `backend/tests/contracts/test_retired_knobs.py`
    - `backend/tests/contracts/test_similarity_holdout_mark.py`
    - `backend/tests/pipeline/test_top_stories_api.py`
    - `backend/tests/support/copy_config.py`
    - `frontend/scripts/test-scope.ts`
    - `docs/architecture/contracts/ledger-registry.md`
    - `docs/architecture/contracts/persistence.md`
    - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
    - `docs/architecture/publishing/committing.md`
    - `docs/architecture/publishing/how-a-day-is-ordered-and-what-each-desk-published.md`
    - `docs/architecture/sources/discovery.md`
    - `docs/concepts/config.md`
    - `docs/concepts/growing-reads.md`
    - `docs/concepts/partitions.md`
    - `docs/concepts/placement.md`
    - `docs/reference/repository-layout.md`
    - `TODO/20261008-63-topic-event-story-clustering-plan.md`
    - `TODO/20261210-typescript-event-clustering-plan.md`
- **Acceptance gates:**
  - Local: `npm --prefix frontend run test:changed -- --list`, `npm --prefix frontend run test:changed -- --group all`, and bounded repository search across `backend/`, `frontend/`, `services/`, `packages/`, `tools/`, `config/`, `.github/`, and `docs/` confirming zero remaining imports or references to `idhazh.similarity`, `idhazh.content_similarity_judge`, `cluster_stories`, `group_story_window`, `assemble.same_story`, `build_title_vectors`, or `leading_stories`.
  - CI: Full CI (`gates`, `bun`, `site`, `published-columns`) passes green on the merge candidate.
- **Oracle:** With `backend/idhazh/similarity/` and `backend/idhazh/content_similarity_judge/` absent, a fresh canary and day-assembly run produces valid `DigestDay` JSON, monthly 384-dim browser search shards (`frontend/public/assist/index/`), `story-clusters` Parquet observations, and Top-stories leads through TypeScript services alone, while `rg` across production code, tests, workflows, and living `docs/` returns zero matches for deleted Python clustering symbols. This oracle proves complete removal without breaking shared browser-search or retrieval-archive paths; it does not remove historical mentions in closed `TODO/` archives that record earlier milestones.

Table P - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| P1 | Move `vector_bytes` into `backend/idhazh/embed.py` before deleting `group_story_window.py` so monthly browser-search index construction (`assemble.py` + `backfill_vectors.py`) retains its int8 byte serializer with zero clustering imports. | Fowler |
| P2 | Remove `assemble.same_story` and `assemble.same_story_window_hours` from `config/idhazh.json` and `SameStoryConfig` from `backend/idhazh/contracts/knobs/placement.py` only in Row #7 after Row #3 (Python runtime consumers) and Row #6 (`frontend/src/lib/server/config.ts` `committedFloor()`) have both cut over to `config/cluster-stories/` (reader-before-writer ordering). | Fowler |
| P3 | Keep non-clustering `backend/idhazh/story_dataset/` archive/checkpoint/retrieval modules (`.github/workflows/story-archive-encoding.yml`), removing only `predictions.py` connected-components clustering and `metrics.py` once Row #1 and Row #2 replace them in TypeScript. | Fowler |
| P4 | Update the status banner on `TODO/20261008-63-topic-event-story-clustering-plan.md` so it no longer points readers at `backend/idhazh/assemble.py` as the live clustering owner. | Fowler |

Table Q - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| Q1 | Delete `backend/idhazh/embed.py` and root `onnxruntime`/`tokenizers` dependencies during clustering cleanup | Breaks `frontend/public/assist/index/` 384-dim int8 browser search vector generation and `backfill_vectors.py`, which serve reader search rather than event clustering. | Porting browser-search shard generation and `backfill_vectors.py` to TypeScript and re-verifying WASM browser search compatibility (~2 additional PRs). | Fowler |
| Q2 | Delete `backend/idhazh/story_dataset/` in full because its folder name starts with `story_` | Destroys shared archive-checkpoint, portable-evidence, and retrieval-benchmark infrastructure actively run by `.github/workflows/story-archive-encoding.yml`. | Rebuilding archive encoding and retrieval evaluation workflows from git history. | Fowler |
