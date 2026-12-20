# Recover digest publication

**Last Updated**: 2026-12-20

**Level**: 3 - recovery writes published data across the pipeline and site boundary; row 1 alone is Level 2.

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | A scheduled Content refresh built its digest but spent its 15-minute publication budget while `main` kept advancing, so its retained output was never published; the budget is raised and that output is recovered without regenerating summaries. |
| Hard scope - in | Raise the Assemble publication deadline to 30 minutes and its job limits to 60 minutes; check retained inputs, run the existing recovery, and verify the resulting site. |
| Hard scope - out | See Table A. |
| ESCALATE triggers | 1. Required artifacts are missing, expired, corrupt, or from a different attempt. 2. Check-only refuses or times out. 3. Publication cannot be confirmed, conflicts, or reports an unexpected result. 4. Recovery requires application code, a persisted contract, or a trust boundary change. 5. A changed published day cannot be verified on the live site. |
| Chosen strategy | Raise the budget as a config value together with its job limits, then reuse the native retained-input recovery against the main that carries it; preserve its checks and deduplication. |
| Execution | One maintainer, parallel N = 1: row 2 publishes against the main that row 1 produces, so the rows are sequential. Execute per `docs/how-to/execute-a-plan.md`. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan; keep parallel N = 1 row in flight; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

**Table A. Deferred work**

| ID | What is out | Cost of leaving it out | What brings it in |
| --- | --- | --- | --- |
| A1 | A durable answer to publication contention: a candidate is rebuilt whenever `main` advances, and Work shards keep advancing it | A longer budget allows more rebuilds but does not make one cheaper, so a run can still spend all 30 minutes rebuilding. | A design discussion once the recovery has landed. |
| A2 | Naming the cause of a publication failure: the failed run ended with the generic `CHECK` code | The next failure is again read from the receipt and the task timings. | The same discussion. |

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Give Assemble a 30-minute publication deadline | - | A | DONE | - | - | - |
| 2 | Recover retained scheduled output | 1 | A | PENDING | - | - | - |

## 2. Row #1 - Give Assemble a 30-minute publication deadline

- **Scope:** Raise `deadline_seconds.assemble` from 900 to 1800 seconds and both Assemble job limits from 30 to 60 minutes, so setup, the site rebuild, the bundle gate, the review step and evidence upload still fit after a full budget.
- **Files touched:**
  - `config/push-retry.json`
  - `.github/workflows/digest.yml`
  - `.github/workflows/digest-recovery.yml`
  - `backend/tests/workflows/test_commit_script.py`
  - `docs/architecture/publishing/committing.md`
  - `docs/architecture/cluster-stories.md`
  - `TODO/20261220-recover-digest-publication-plan.md`
- **Acceptance gates:** Local: the production config loads through `load_retry`, and `backend/tests/workflows/test_commit_script.py -k production_backoff` passes. CI: the pull request's checks pass on the merge candidate.
- **Oracle:** `test_the_production_backoff_grows_and_caps` reads the committed config and asserts the `assemble`, `work` and default deadlines. It cannot settle whether 30 minutes is enough while Work shards keep committing to `main`.

**Decisions**

| # | Decision | Authority |
| --- | --- | --- |
| D1 | The job limit is twice the publication deadline, the ratio the previous pair kept. | Executing maintainer |
| D2 | The limit stays a literal in each workflow, with a comment naming the config key it must stay above; R2 prices reading it from config. | `CLAUDE.md` Guardrail #6 |
| D3 | The value changes in place. Neither `load_retry` nor `PushRetrySchema` bounds it, so no schema, version stamp or reader changes. | `CLAUDE.md` Guardrail #3 |

**Rejected alternatives**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| R1 | Raise only the config value | The 30-minute job limit would end the job before the deadline, so a long run would be killed by the platform instead of failing with a recorded result. | Two fewer lines; every run that spends its budget loses its structured failure. | Executing maintainer |
| R2 | Read the job limit from config, as the Work job does for its shard limit | The Work limit comes from a planner output, and the recovery workflow has no planner job to carry one. | A config-reading step in the recovery workflow and an output on the planner job; price it by counting the lines in `services/feed-ingest-plan/scripts/read-digest-run-controls.ts` and that workflow. | Executing maintainer |

## 3. Row #2 - Recover retained scheduled output

- **Scope:** Recover source run `50626017174`, attempt `1`, for UTC day `2026-12-20`, using the existing recovery and Pages workflows against the main that carries row 1.
- **Files touched:** None. The plan-doc is deleted by the closure change when this row is verified.
- **Procedure:**
  1. Re-read the source run, its attempt, the current day manifest and fragment on main, and any recovery runs already in flight; do not duplicate a successful or active recovery. Recheck that `planner-article-text-50626017174-1` and every `items-N` artifact for the authenticated successful worker inventory exist and have not expired. At investigation time the earliest worker artifact was due to expire on `2026-12-27` at `14:53 UTC`; use the live artifact metadata as authority.
  2. Dispatch `digest-recovery.yml` on `main` with `source=retained`, `source_run=50626017174`, and `check_only=true`. Wait for that exact run. Inspect `recovery-evidence`, the command result, the receipt, and the reported planned, published and failed item counts. Stop if checks refuse, evidence is absent, or the timeout is reached. A check-only pass does not authorize stale candidate bytes for delivery. It neither pushes nor retries, so it may run before row 1 lands.
  3. Once row 1 is on `main`, dispatch the same recovery with `check_only=false`; the publisher revalidates the original artifacts against the then-current main. Wait for that exact run and verify the structured terminal result and observed main revision. Do not retry a refusal or uncertain push without first checking whether the required output landed.
  4. For a changed day, verify the confirmed main revision contains the recovered run and its fragment, and its digest and run manifest agree. Trigger `pages.yml` on `main` only if a successful deployment covering that revision has not already occurred. Wait for the Pages deploy and verify the served `digest/2026/12/20/digest.json` against the confirmed revision. If the recovery reports `no-changes` or `already-on-main`, verify its reported result against main and the deployed site instead of assuming a new fragment is required.
- **Acceptance gates:** Local: no code changes or application tests. CI: the exact check-only recovery and publishing recovery succeed with validated terminal results; if content changed, a Pages deployment covering the observed revision succeeds. Record run URLs, resulting revision and item counts; read current main and the live digest rather than relying on workflow status alone.
- **Oracle:** The retained recovery's confirmed result and the current main and deployed day agree on the recovered output, accounting for deduplication; this does not prove future publication will survive contention.

**Decisions**

| # | Decision | Authority |
| --- | --- | --- |
| D4 | Reuse completed planner and worker artifacts, not model inference; recovery validates identities, artifact digests and the current base. | `docs/reference/github-actions.md`, Assembly recovery |
| D5 | Check privately before publication; submit the original run again to publish, not the previously checked candidate. | `docs/architecture/publishing/committing.md` |
| D6 | The failed run's retained timings fit its 900-second publication budget expiring during a rebuild while Work shards kept committing to `main`; its terminal result was the generic `CHECK`, so the final internal step is inferred from timings, not named by the error. | Source run's retained publisher evidence and `services/digest-publisher/src/execute-publisher-command.ts` |
| D7 | A separate refresh has since published the same day. Let the recovery merge and deduplicate against current main; the source run's selected count is not the expected number of new items. | Current day manifest and `docs/architecture/publishing/committing.md` |

**Rejected alternatives**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| R3 | Rerun planner and model workers | Existing completed work can be recovered without replacing the input or running inference again. | Another full refresh consumes runner and model time and may select different articles; its duration is measurable from that run. | `docs/reference/github-actions.md`, Assembly recovery |
| R4 | Publish the retained receipt or a checked candidate directly | A receipt is not delivery authority and the current base can change. | Bypassing admission and revalidation risks publishing inconsistent data; a safe alternative requires a separately reviewed design. | `docs/architecture/publishing/committing.md` |
