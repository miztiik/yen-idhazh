# Retire the shared Python Git publisher

**Last Updated**: 2026-12-20

**Level**: 5 for the delivery authority decision; 3 for each reversible caller cutover. No persisted shape changes.

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | Keep the same publication behavior for active callers while replacing the shared Python Git writer with the native delivery package from #2507. |
| Hard scope - in | Move every ordinary `main` writer in Table A; preserve its outputs, refusal behavior and retry policy; remove the old writer and its unused support only after the last caller moves. |
| Hard scope - out | See Table B. |
| ESCALATE triggers | Stop if a named caller requires changed workflow or persisted output semantics, wider path or remote authority, or a retained handoff. Stop if a live caller has no parity proof and the missing behavior cannot be supplied within this boundary. Follow [scope-change handling](../docs/how-to/handle-scope-change.md). |
| Chosen strategy | Fowler owns the design: switch one verified producer at a time to a native Git transaction, then remove the duplicate implementation. |
| Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 4. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

Table A - Production callers on `main` at `493e5d0f759d8396baf0720f03e68b40df26c8f2`

| ID | Workflow / job | Python entry point under `backend/utilities/` | Behavior to preserve |
| --- | --- | --- | --- |
| A1 | `pages.yml` / `record` | `record_pages_publication.py` | Append the terminal Pages result to `state/raw/pages-publications/`, including skipped and failed runs. |
| A2 | `idhazh-pipeline-tests.yaml` / `commit` | `pipeline_test_publish.py` | Admit only verified new raw trial ledgers and traces belonging to this run and attempt; skip identical earlier files. |
| A3 | `live-telemetry.yml` / `publish`, step `record` | `record_live_telemetry_run.py` | Append the terminal run row. The second snapshot pass consumes `record_base` and `record_commit` to decide whether it can cache the delivered snapshot. |
| A4 | `idhazh-gardener.yml` / `publish-fingerprints` | `gardener_fingerprint_publish.py` | Append verified opening and task evidence from the named producing attempts, including after the history job. |
| A5 | `idhazh-gardener.yml` / `run-tasks` | `gardener_publish.py` | Land exact writes, deletions and evidence atomically; retry a harmless change to `main`, but skip the whole shard on stale targets without running its tasks again. |

Table B - Boundaries not moved by this plan

| ID | What stays | Cost of leaving it | What would bring it in |
| --- | --- | --- | --- |
| B1 | Python producers, ledger readers and domain policy | A migrated job may still need both runtimes. | A separate producer cutover with parity for its domain contracts. |
| B2 | The Live telemetry snapshot's separate orphan branch | Its specialized writer remains Python. | A ref-specific migration proving the single-commit branch and cache behavior; the normal `main` transaction is not that operation. |
| B3 | Gardener's scheduled corpus history rewrite | Its specialized writer and shared identity/retry readers remain Python. | A separate design for rewriting history with its existing lease, cadence and refusal rules. |

Table C - Settled delivery contract

| ID | Decision | Authority |
| --- | --- | --- |
| C1 | Keep producer admission in its existing caller: validate writer identity, bytes and deletion completion, and declare permissions from task configuration or the ledger registry. One job-local Bun child owns all Git mutations for the migrated caller. Supply the checkout and source root in trusted startup, not artifact data. Use one transient JSON request and one validated result; no retained artifact, network listener, or shell interpolation. | Fowler |
| C2 | The strict TypeScript request contains trusted `authority` (`write_permissions`, `delete_permissions`, `committer`, `retry`, `task_key`, optional `max_pushes`) and `request` (`source_tip`, `message`, `writes`, `deletions`). A write is a named relative `path`, `sha256`, `immutable` flag and original `baseline` (plain mode and blob ID, or null). A deletion is a named relative `path` and non-null original `baseline`, from an independently proved completed removal. Source paths match destination paths for these producers. Keep the original source revision separate from the candidate parent and the persisted writer's code identity. Reuse native path, baseline, committer and retry validators; do not derive permissions from operation paths. | Fowler |
| C3 | Use `commitPreparedBatch` for the transaction. The native caller-policy layer validates the original mode/object evidence, fetches the current `main`, and submits a batch on that exact parent. First check all original operations for idempotence. Otherwise drop only identical immutable writes from the candidate, refuse different bytes at an immutable identity, and refuse the entire batch on any changed mutable or deletion baseline. Confirm safe parents and all original effects on the observed tip, including already-present writes and absent deletions. Require plain files and the same refusal when a Git clean filter would alter confirmed bytes. Never substitute the fetched baseline for the original proof. | Fowler |
| C4 | `commitPreparedBatch` alone refuses any parent movement. Its sibling `safe_persist_data` verified mode can retry writes on descendants but cannot delete and reports the observed tip, not the winning candidate. These jobs need guarded reapplication without an ancestry requirement on the original producer revision (A4 follows a possible history rewrite), and A3 needs the actual candidate. Reuse the exact transaction and add only this proven policy. Do not change the existing native API results, HTTP routes or their current callers. | Fowler |
| C5 | Use the existing committed Git identity, per-task retry deadline and backoff; count actual pushes against any caller cap. Only retry a known rejection or a move before acceptance, after rechecking C3. Resolve uncertainty by bounded checks of the same evidence, never by pushing again. Return the existing `PublicationResult` fields: empty is `no-changes`, exact effects supplied by another writer are `already-on-main`, and `landed` requires confirmed effects and our candidate. Source mismatch is `stale`; invalid evidence or authority is `integrity-refused`. Keep pre-push preparation failure, rejected or unconfirmed push, and accepted-but-lost effects distinct; verified contention on exhaustion is `lost`, not a stationary refusal. Keep `candidate` and `base` bound to the same attempted commit and its sole parent, separate from `observed_tip`. | Fowler |
| C6 | Leave ledger schemas, raw paths and identities, `PublicationReceipt`, and committed history unchanged. No dual writers or runtime fallback. If a cutover regresses, revert that caller's wiring; if the cleanup has landed, restore its writer first. Resolve uncertain pushes before retrying or reverting a caller. | Fowler |

Local gates use the [shared selector](../docs/how-to/run-the-gates.md) to list the changed scope, the named focused oracle, and `actionlint` on changed workflows. CI runs the selected gates on the exact merge candidate. Tests use disposable Git origins and real producers, not live writes or fake Git responses. Where scheduled evidence is useful after merge, read the next normal run's outcome and named commit/record; use C6 if it disagrees. Do not dispatch a production write as a test.

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Land Pages outcome records through TypeScript | - | A | DONE | `animated-garbanzo` | - | Fowler |
| 2 | Land verified trial artifacts through TypeScript | 1 | B | DONE | `delivery-trials` | - | Trials |
| 3 | Preserve Live telemetry record commit evidence | 1 | B | DONE | `delivery-live` | - | Fowler |
| 4 | Land verified Gardener control evidence through TypeScript | 1 | B | DONE | `delivery-control` | - | Control |
| 5 | Land complete Gardener shards through TypeScript | 4 | C | DONE | `delivery-shards` | - | Fowler |
| 6 | Delete the unused Python writer and tests | 2, 3, 5 | D | DONE | `delivery-cleanup` | - | Fowler |

## 2. Land Pages outcome records through TypeScript

### Row #1 - Land Pages outcome records through TypeScript

- **Scope:** Ship the native handoff with A1 as its first real consumer, limited to immutable writes.
- **Files touched:**
  - `packages/data-delivery/src/main-delivery-contract.ts`
  - `packages/data-delivery/src/land-completed-main-batch.ts`
  - `packages/data-delivery/src/land-completed-main-cli.ts`
  - `packages/data-delivery/src/safe-persist-data-contract.ts`
  - `packages/data-delivery/src/safe-persist-data.ts`
  - `packages/data-delivery/test/git-fixture.ts`
  - `packages/data-delivery/test/land-completed-main-batch.test.ts`
  - `packages/data-delivery/test/safe-persist-data.test.ts`
  - `backend/utilities/native_publication.py`
  - `backend/utilities/publish_to_repo.py`
  - `backend/utilities/record_pages_publication.py`
  - `backend/tests/ledger/test_publish_live_telemetry.py`
  - `.github/workflows/pages.yml`
  - `docs/architecture/publishing/committing.md`
- **Acceptance gates:** Local: `bun run check` and the focused native batch spec in `packages/data-delivery`; Pages case in `backend/tests/ledger/test_publish_live_telemetry.py`. CI: selected Python and native gates, unchanged delivery consumers included.
- **Oracle:** The real recorder against a shallow fixture checkout with a moved origin appends only its exact Parquet row, reports the same outcome and dry-run behavior, and refuses a mismatched byte, unsafe path or incomplete confirmation without a second push. This does not prove hosted checkout auth or the schedule.

| # | Decision | Authority |
| --- | --- | --- |
| D1 | Keep A1's `always()` behavior, writer identity and logging. Establish C1-C6, refusing non-immutable writes and deletions until Row #5. Keep the actual candidate in the private transaction result so the Pages log retains its commit evidence. Put the shared Python result type in the bridge; the old writer imports it until removal. Reuse the publication runtime setup in the `record` job. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Ship a generic bridge before real use | No existing job proves the boundary. | An additional PR and repeated setup work, with no operational gain. | Fowler |

#### 1 - CLOSED 2026-12-20 (PR #2537)

- `a82fe78e48daaa1199fe4cb815ee9c30d2b97a2b` landed on main after the selected CI jobs passed for `e5b0392b01b2377795c69d3bb847df4fcfddf928`.
- The real recorder preserved exact Parquet bytes and the original writer revision with a moved parent. [Delivery and confirmation rules](../docs/architecture/publishing/committing.md#deliver-completed-python-output-to-main) describe the durable behavior.

## 3. Land verified trial artifacts through TypeScript

### Row #2 - Land verified trial artifacts through TypeScript

- **Scope:** Switch A2 after its existing raw/trace validation, without changing trial generation or retained replay.
- **Files touched:**
  - `backend/utilities/pipeline_test_publish.py`
  - `backend/tests/workflows/test_extra_publishers.py`
  - `.github/workflows/idhazh-pipeline-tests.yaml`
  - `docs/reference/github-actions.md`
- **Acceptance gates:** Local: pipeline collector cases in `backend/tests/workflows/test_extra_publishers.py`. CI: selected Python workflow and integration gates using the real native runtime.
- **Oracle:** Submit a real trial artifact with a previously committed file and an owned new raw/trace pair to a disposable origin; only the pair may land, and foreign or conflicting bytes must refuse the batch. This cannot prove hosted artifact availability.

| # | Decision | Authority |
| --- | --- | --- |
| D2 | Keep trial contract checks, case-root authority, current-run admission and commit job conditions in place. Install the existing publication runtime in the `commit` job and pass only the validated completed paths to C1. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E2 | Port the trial runner with delivery | The runner's ledger checks are inputs, not a Git dependency. | Rebuild trial orchestration and prove persisted formats unrelated to the write switch. | Fowler |

## 4. Preserve Live telemetry record commit evidence

### Row #3 - Preserve Live telemetry record commit evidence

- **Scope:** Switch A3 and carry the actual native candidate and parent to the existing snapshot cache check.
- **Files touched:**
  - `backend/utilities/record_live_telemetry_run.py`
  - `backend/tests/ledger/test_publish_live_telemetry.py`
  - `docs/architecture/publishing/live-telemetry.md`
- **Acceptance gates:** Local: `backend/tests/ledger/test_publish_live_telemetry.py`. CI: selected Python gates using the real native runtime; no snapshot branch deployment.
- **Oracle:** Let another valid commit follow the record before verification. The real second-pass reader must receive the record candidate and its parent, not the later tip, and withhold cache confirmation if named snapshot inputs moved. This cannot prove cache service availability.

| # | Decision | Authority |
| --- | --- | --- |
| D3 | Use the actual candidate returned by the private handoff. Keep A3's existing runtime, `record` condition, dry-run and output keys. Emit revision keys only on a confirmed landed append under C5. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E3 | Pass the observed tip as `record_commit` | A later writer may have changed inputs the snapshot never read. | An incorrect cache hit can skip a required refresh; recovering needs another snapshot run. | Fowler |

## 5. Land verified Gardener control evidence through TypeScript

### Row #4 - Land verified Gardener control evidence through TypeScript

- **Scope:** Switch A4 without moving collection, host linking, or the history job.
- **Files touched:**
  - `backend/utilities/gardener_fingerprint_publish.py`
  - `backend/tests/gardener/test_control_fingerprints.py`
  - `.github/workflows/idhazh-gardener.yml`
  - `docs/architecture/publishing/idhazh-gardener.md`
- **Acceptance gates:** Local: `backend/tests/gardener/test_control_fingerprints.py`. CI: selected Python integration gates, including the retained history tests.
- **Oracle:** After a disposable origin replaces the producer's ancestry, one exact append admits the named attempts and host links, leaves unrelated files unchanged, and rejects conflicting evidence without writing. This does not exercise the scheduled production rewrite.

| # | Decision | Authority |
| --- | --- | --- |
| D4 | Prepare native delivery in A4's sparse checkout without making optional machine capture a delivery prerequisite. Preserve the verified control artifacts and terminal status; use C3 without requiring the original source to be an ancestor of the new parent. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E4 | Require verified delivery's original ancestry | Valid evidence can arrive after an authorized history replacement. | Miss the control records for those wakes or change when the history job runs. | Fowler |

## 6. Land complete Gardener shards through TypeScript

### Row #5 - Land complete Gardener shards through TypeScript

- **Scope:** Add guarded replacements and deletions for A5 and move its whole batch without changing task execution.
- **Files touched:**
  - `packages/data-delivery/src/main-delivery-contract.ts`
  - `packages/data-delivery/src/land-completed-main-batch.ts`
  - `packages/data-delivery/src/land-completed-main-cli.ts`
  - `packages/data-delivery/src/safe-persist-data.ts`
  - `packages/data-delivery/test/land-completed-main-batch.test.ts`
  - `backend/utilities/gardener_publish.py`
  - `backend/tests/gardener/test_run_summary.py`
  - `backend/tests/gardener/test_sparse_shard.py`
  - `.github/workflows/idhazh-gardener.yml`
  - `docs/architecture/publishing/idhazh-gardener.md`
- **Acceptance gates:** Local: native batch spec and the existing gardener publication/sparse-shard cases. CI: selected native and Python gates, including existing runner and outcome checks.
- **Oracle:** From a sparse blobless checkout, a harmless concurrent change still permits exact writes and deletions with unchanged original baselines. Change one target and the whole batch must stay off `main`, including the shard record; an uncertain push is never attempted again. Check named bytes, modes and deletes, actual attempts, unchanged index, and the single terminal report. This does not measure runner contention or network time.

| # | Decision | Authority |
| --- | --- | --- |
| D5 | Keep planner shards' supplied source revision and other shards' existing source lookup. Preserve add/write versus delete authority, attempt cap, and outcome mapping: stale/lost warns and skips, integrity or a refused push is reported distinctly from failed preparation. Make Bun delivery setup required for all publishing shards. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E5 | Retry by stamping every operation onto the latest parent | A new parent does not make completed work current. | Risk overwriting a newer ledger or reporting a partial shard as delivered. | Fowler |

## 7. Delete the unused Python writer and tests

### Row #6 - Delete the unused Python writer and tests

- **Scope:** Remove the uncalled write implementation and obsolete tests/docs, retaining live producer, evidence, and Git read support.
- **Files touched:**
  - `backend/utilities/publish_to_repo.py`
  - `backend/utilities/publication_git.py`
  - `backend/utilities/publication_request.py`
  - `backend/utilities/publication_conflict.py`
  - `backend/utilities/publication_evidence.py`
  - `backend/utilities/publication_inputs.py`
  - `backend/utilities/native_publication.py`
  - `backend/tests/gardener/test_shared_publisher.py`
  - `backend/tests/workflows/_harness.py`
  - `backend/tests/workflows/test_commit_script.py`
  - `backend/tests/workflows/test_digest_publication.py`
  - `backend/tests/workflows/test_publication_conflict.py`
  - `packages/data-delivery/src/safe-persist-data.ts`
  - `packages/data-delivery/test/land-completed-main-batch.test.ts`
  - `docs/architecture/publishing/committing.md`
  - `docs/architecture/publishing/console-payloads.md`
  - `docs/architecture/what-still-runs-in-python.md`
  - `docs/reference/benchmarks/push-retry-tests.md`
- **Acceptance gates:** Local: before deletion, record each retired test case and its surviving oracle or retired behavior; run the focused native and caller cases affected by removal. CI: full selected gates on the merge candidate, with native coverage for the retired write path.
- **Oracle:** Re-search the candidate tree manually for `publish_to_repo`, its write-side `Repository.objects`, `Repository.candidate`, `Repository.push`, and `prepare`/`preparation_scopes`. No live caller or active doc may require a deleted name; every Table A caller must still land or refuse through the native path against a disposable origin. This cannot establish what unregistered external scripts import.

| # | Decision | Authority |
| --- | --- | --- |
| D6 | Remove the obsolete Python refresh callback and conflict test harness only where the current tree has no real caller. Preserve retry, integrity, exact-operation and dirty-index coverage in the replacement; keep independent Digest recovery checks. Keep named readers for article replay and telemetry, and identity and retry readers used by snapshot/history. Historical PR and plan records are not live instructions. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E6 | Keep the old publisher as a fallback | An uncertain push is not permission to switch implementations. | Retain two delivery policies, two sets of fixes, and a path to a second write. | Fowler |
