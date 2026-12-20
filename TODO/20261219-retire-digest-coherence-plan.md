# Retire the Digest coherence score

**Last Updated**: 2026-12-19
**Level**: 5 - retires a persisted eval column and its daily aggregate.

## 0. Operating contract

Table A - Operating contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Stop spending encoder time comparing neighboring summary sentences when the score can reward repetition and does not drive a quality decision. |
| A2 | Hard scope - in | Remove the worker's coherence encoding and arithmetic; retire the eval column, daily statistic, console column, and runnable P7 comparison; update directly affected tests, living docs, and pending plan instructions. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | Stop if a current reader requires fresh scores or if a loss of any retained eval fact or row is found. Do not merge while old-revision jobs can read files stamped with the new contract. |
| A5 | Chosen strategy (proposed) | One PR: remove the measurement and use the existing named-retired-field readers for old data. Existing files are not rewritten for the cutover; ordinary repacking drops the old score, not the row. Fowler and Andre. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 1: the writer, readers, and publication gate must ship together. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Archive rewrite, export, or Data Explorer compatibility shim | The retired column is not guaranteed in the current archive after normal repacking. Its old values remain in earlier Git revisions. | A named requirement to query those values from current files. |
| B2 | A replacement Digest metric or a separate quality judge | Digest gains no new measure of flow. HHEM still checks source support; standalone UniEval remains available. | A separate proposal naming the failures the judge must catch and a human-rated sample that can verify it. |
| B3 | Changes to tags, Archive search, Story clusters, or removal of the old Python encoder | The shared encoder and the rest of its migration remain in place. | Their own behavior changes, including the separate in-process encoder retirement. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan; keep parallel N = 1 row in flight because the persisted writer and readers ship together; consult a persona only where two answers would lead to different code; do not merge; hand off the PR after the gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Retire the Digest coherence score and its reporting | - | A | IN PROGRESS | solid-fishstick | - | - |

## 2. Retire the Digest coherence score and its reporting

### Row #1 - Retire the Digest coherence score and its reporting

- **Scope:** Ship one PR that deletes the measurement, keeps historical eval rows readable, and removes the remaining live uses without replacing the metric.
- **Files touched:**
  - New: `backend/idhazh/declare_encoder_protocol.py` (move the existing `Encoder` protocol; do not bind it to the retiring local runtime).
  - Repoint shared protocol imports: `backend/idhazh/assemble.py`, `backend/idhazh/classification.py`, `backend/idhazh/stages/assemble.py`, `backend/tests/test_search_encoder_client.py`, `backend/utilities/check_arm_reproduces_itself.py`, `backend/utilities/decide_dev_labels.py`, `backend/utilities/encode_named_texts.py`, `backend/utilities/encode_with_python_arm.py`, `backend/utilities/encode_with_service_arm.py`, `backend/utilities/time_encoder_calls.py`. Keep the benchmark-only splitter in `backend/utilities/encode_named_texts.py` and its existing punctuation and blank handling; this keeps P1's input set.
  - Retire the writer and schemas: `backend/idhazh/stages/work.py`, `backend/idhazh/evals/score.py`, `backend/idhazh/contracts/eval_row.py`, `backend/idhazh/contracts/day_metrics.py`, `backend/utilities/build_canary_day.py`, `tools/check-publication/src/python-owned-ledger-projections.ts`. Delete `backend/idhazh/evals/embedding_metrics.py` after moving its two surviving pieces.
  - Remove the runnable P7 branch and its score-ledger input from `backend/utilities/measure_encoder_parity.py`, `backend/utilities/run_parity_at_committed_level.py`, `backend/utilities/judge_parity_readings.py`, and `backend/utilities/describe_parity_run.py`. Keep `backend/utilities/read_parity_inputs.py`, `backend/utilities/judge_parity_readings.py`, and `backend/utilities/describe_parity_run.py` for shared P1-P6 inputs and verdicts; remove only their P7-specific pieces. Delete `backend/utilities/compare_summary_coherence.py`.
  - Remove the table column, its data handoff, and the now-unused recorded-instrument reduction: `frontend/src/lib/console/eval-instruments.ts`, `frontend/src/lib/console/model/Cards.svelte`, `frontend/src/lib/console/model/work.ts`, `frontend/src/routes/console/model/+page.server.ts`, `frontend/src/routes/console/model/+page.svelte`.
  - Backend checks: `backend/tests/test_evals.py`, `backend/tests/contracts/test_day_metrics.py`, `backend/tests/test_day_metrics_producer.py`, `backend/tests/pipeline/test_eval_row.py`, `backend/tests/ledger/test_persist.py`, `backend/tests/ledger/test_published_columns.py`, `backend/tests/ledger/test_live_snapshot.py`, `backend/tests/gardener/tasks/test_compaction.py`, `backend/tests/test_assemble_embeddings.py`, `backend/tests/test_measure_encoder_parity.py`, `backend/tests/test_measure_encoder_parity_arms.py`. Move the splitter case to the parity tests, then delete `backend/tests/test_embedding_metrics.py`. Remove only coherence-specific tests and inputs; keep the shared eval fixtures and remaining assertions.
  - Console checks: `frontend/tests/console-model-builder.spec.ts`, `frontend/tests/console-model-instruments.spec.ts`, `frontend/tests/console-model-ledgers.spec.ts`, `frontend/tests/support/model-route.ts`. Use an existing table journey to prove the column is gone and the remaining figures still render.
  - Living docs: `docs/concepts/summary-metrics.md` (owns the rationale), `docs/concepts/evaluation.md`, `docs/concepts/principles.md`, `docs/concepts/console-design/what-the-quality-and-source-panels-draw.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/publishing/autotune-summary-quality.md`, `docs/architecture/publishing/console.md`, `docs/architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md`, `docs/architecture/text-encoder.md`, `docs/reference/github-actions.md`, `docs/reference/agent-notes/git-and-github.md`. Remove current-behavior claims and point to the owning rationale rather than repeating it.
  - Historical evidence and pending work: `docs/reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md` (note that runnable P7 is historical; point at `604a8066777b413ac2087a174a2a904dc89bdc00` without changing measured results), [Digest coherence retirement](../docs/concepts/evaluation.md#design-rationale) (already implemented in native Work), `TODO/20261011-65-summary-fidelity-judge-plan.md` and `TODO/20261012-65.2-summary-fidelity-judge-plan.md` (supersede the old cosine and proposed `coherence_instrument` stamp through their metric-boundary notes; do not reopen judge work). Preserve completed encoder cutover records in `TODO/20261217-python-out-of-the-digest-path-plan.md`.
- **Acceptance gates:**
  - Local: inspect the shared selection using `npm run test:changed -- --list` from `frontend`; use the selected lint and type checks and the smallest named test selection for debugging. Consult the [gate guide](../docs/how-to/run-the-gates.md). No new fixture files, workflow-content tests, or benchmark run.
  - CI: verify the merge candidate once, including backend ledger and compaction, the frontend field-set and vocabulary checks, `test_python_owned_publication_columns_match_pydantic_contracts`, native publication validation, the existing parity arms, and the existing Summaries browser coverage. Repurpose the historical eval migration case and old-layout Parquet coverage using bounded inputs. Old and new files must both pass the current verifier; a freshly stamped file with the retired column must not.
  - Published site: integrated smoke on Summaries and one cross-page navigation, including a missing or empty score record. Confirm Daily figures and faithfulness still render without the removed column and there are no new console errors or unexpected 404s. Review the remaining table against the [design system](../docs/concepts/design-system.md).
  - After merge: observe the next scheduled Digest run; inspect a named new eval file and its day record for absent coherence and retained HHEM. No manual dispatch, archive rewrite, or new merge gate for that observation.
- **Oracle:** The existing legacy read and real Parquet round-trip cases accept a non-null old coherence cell without setting the row aside, preserve the row's identity and every retained score, and write a current layout without the retired cell or day instrument. The checks cannot quantify the runtime savings or identify private Data Explorer queries.

Table D - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | First relocate the encoder protocol and preserve the P1 splitter without changing behavior. Then retire P7 before removing its input in the same PR. Keep P1-P6, their original input and comparison semantics, and the report's no-text and repeatability checks. A rerun that compares against old Python vector bytes still needs a Python-written day. | Andre, Fowler |
| D2 | Remove `coherence` from `EvalRow` and from `INSTRUMENT_COLUMNS` in `day_metrics.py`. Put the retired name in `DROPPED_CELLS` in `eval_row.py`; the existing JSON, ledger, and nested day-metrics readers already use that list. Date-stamp both changed contracts on the UTC implementation date and record their changelog entries. Update the TypeScript publication column list and its stamp in the same commit before publishing new data. | Fowler |
| D3 | Reject unknown or invalid retained data as before. Do not change a historical row's version, identity, HHEM values, band, or scorer identity. Keep the HHEM verdict bundle and `scorer_version` stable for new rows: the verdict did not change, and a new identity would split otherwise comparable HHEM drift readings. The row schema version identifies the layout change. | Fowler, Andre |
| D4 | The cutover does not edit old files. Compaction, live snapshots, and explicit day rebuilds use the current schema and will omit retired values when they re-emit old data. After new stamps are written, do not roll back to an older reader that refuses those files; keep compatibility through any forward correction. | Fowler |
| D5 | Delete only the Digest measurement. A daily distribution was a count, sum, quartiles and range over already recorded scores, not a second model pass or the source of the console table. P7 compared the same text through both encoders; the old value measured normal variation in a Python rerun, not what a good summary should score. Neither justifies collecting the score indefinitely. | Andre, Fowler |
| D6 | Keep HHEM and the standalone UniEval routes, prompts, scores, and checks unchanged. Keep the compression chart and summary-length legend, which do not use the deleted daily reduction. No placeholder column or new quality decision. | Andre, Fowler |

Table E - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Stop scoring but keep a nullable historical field in current rows | No named current consumer needs a dedicated historical column after repacking. | Keeps an otherwise dead schema field and validators/projections in both languages; fresh records carry an empty column. It does preserve old values in newly packed files. | Fowler |
| E2 | Hide the console column while keeping the score for P7 | Hiding it would leave the inference running for a comparison about a retired score. | The worker still encodes each sentence of each eligible summary, and telemetry still carries the unused reading. | Andre |
| E3 | Replace it with whole-summary judging in Digest | A different evaluation design is not needed for removal. | Introduces model inference, calibration and runtime cost on the publishing path; testing on a bounded human-rated sample would be needed to justify it. | Andre |
