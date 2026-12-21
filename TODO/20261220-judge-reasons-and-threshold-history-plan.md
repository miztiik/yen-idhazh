# Judge reasons for non-YES readings, and a leaner threshold-history

**Last Updated**: 2026-12-21
**Level**: 5 - adds persisted columns and changes the judge prompt and grammar (a new meaning stamp); retires persisted columns.

## 0. Operating contract

Table A - Operating contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Let an operator read why the content-similarity judge answered NO or UNCLEAR on a canary or a drawn pair, at a bounded decode cost, stop writing threshold-history columns that no reader uses, and leave the judge's contracts owned by TypeScript wherever Python no longer needs them. |
| A2 | Hard scope - in | A short model-written reason on NO and UNCLEAR readings, both orders, canaries and drawn pairs alike; storage for it in the runner report, `pair-verdicts` and `threshold-history`; the console canary detail showing it; retiring the written-but-unread `threshold-history` columns named in Table E; moving the runner report and the judge settings to TypeScript-only declarations; moving the `pair-verdicts` and `threshold-history` contracts to TypeScript ownership and deleting their Python declarations. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | Stop and hand back if: the measurement in Row #3 shows any canary verdict change, or drawn-pair verdict changes above the old-config repeat noise; the pinned llama-server build does not enforce the reason length from the grammar; the reason raises a shard past its admitted deadline on a measured night; a reader of a column in Table E is found that Table E does not name; the TypeScript strict schema cannot read a row written before Row #5 once Row #6 lands; carrying threshold history across the new `judge_policy_version` is undecided; in Row #8, current Python-owner compaction and new TypeScript-owner compaction of identical named historical inputs differ in compact bytes, published column names/order/types or settle keys under the same physical renderer, engine version and frozen envelope, or the ledger door's Python paths cannot be switched per ledger without moving another ledger. Report the first differing column or byte range. Original historical compact bytes are inputs, not the output oracle. |
| A5 | Chosen strategy | Move what only the judge's own code reads (runner report, judge settings) to TypeScript first, so later rows edit one declaration. Then contracts accept reasons, writer dark behind a config flag, measure, enable; remove dead columns in two steps (stop writing, then stop declaring) so yesterday's rows stay readable. Move the two ledger contracts last, once, on the final column set, because Python still derives their compaction and publication schema from them. Andre ruled the model side; Fowler ruled the ledger and ownership side. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 2: rows that share the threshold-history contract files or `reduce-similarity-night.ts` run in order, not side by side. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Splitting `threshold-history` into several ledgers, or folding the per-threshold fit columns into one JSON value | The column count stays high for the 84 read columns; the fitter and `judgeCutoffTrialQuery` stay as they are. A split costs a registry entry, a compaction declaration, explorer consent and a join per day read, and gives up the documented single nightly row. | A named reader that cannot work from one row, or a measured reader cost on the wide row. |
| B2 | Slimming `upper_fit_evidence` (the largest text column) | The largest byte share of the row stays. It is the fitter's evidence, so changing it needs a replay-equality check. | A separate plan that names the replay check. |
| B3 | Removing the always-null margin cells inside `canary_answers` | About ten bytes per canary stay. Removal is a second breaking change to a positional shape. | A change that already rewrites the six-cell shape. |
| B4 | Reasons on YES readings | A YES carries no note, so a wrongly confident YES cannot be audited from text. YES adds the most calls, so it would add the most decode cost. | Measured spare runner time and a named audit of YES readings. |
| B5 | Canary-only reasons with a separate canary prompt | A canary would stop being the same instrument as a drawn pair, which is what makes it a check on the real judge. | None; rejected on principle. |
| B6 | A docs-only column map | None: the column map already exists in the "What `threshold-history` stores" section. | Not needed. |
| B7 | Using reasons as input to the fit, to another prompt or to a reader instruction | Reasons stay display-only notes. | A separate design that treats model output as untrusted input (Guardrail #11). |
| B8 | Editing `CLAUDE.md` to name the new TypeScript-owned contracts | Section 1a lists Pydantic as owner of persisted payloads with named exceptions, so it will lag the code. Guardrail #3 already allows the language-native library, so no behaviour changes. | A person approves the wording change; the rows list the sentence in their pull request descriptions. |
| B9 | Moving the gardener, the ledger door's Python paths, the live-snapshot builder or `holdout-pairs` | They stay Python (Row #8 names exactly which Python call sites change and which stay). | A separate plan with its own byte-identical replay check. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 2 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. AUTHOR-AND-STOP until the user authorizes.

## 1. Status Reckoner

Table C - Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Contracts accept reasons | 7 | B | DONE | congenial-parakeet | - | - |
| 2 | Ship the reason request dark | 1 | C | DONE | symmetrical-tribble | - | - |
| 3 | Measure the reason and enable it | 2 | D | IN-FLIGHT - measured-but-not-enabled | studious-guacamole | - | - |
| 4 | Console shows the canary reason | 1 | C | DONE | ubiquitous-invention | - | - |
| 5 | Stop writing the unread columns | 1 | C | DONE | improved-waffle | - | - |
| 6 | Stop declaring the unread columns | 5 | D | DONE | reimagined-funicular | - | - |
| 7 | Own the runner report and judge settings in TypeScript | - | A | DONE | jubilant-umbrella | - | - |
| 8 | Own the two judge ledgers in TypeScript | 2, 6 | E | DONE | musical-carnival | - | - |

## 2. Row #1 - Contracts accept reasons

### Row #1 - Contracts accept reasons

- **Scope:** Declare nullable reason cells in every persisted shape and its hand-written copies, so readers accept them before any writer produces one.
- **Files touched:**
  - `backend/idhazh/contracts/story_similarity_pair_verdict.py`, `backend/idhazh/contracts/story_similarity_threshold_history_row.py` (the runner report is TypeScript-only after Row #7)
  - `services/content-similarity-judge/src/declare-similarity-pair-row.ts`, `services/content-similarity-judge/src/declare-similarity-runner-row.ts`, `services/content-similarity-judge/src/declare-similarity-threshold-row.ts`, `services/content-similarity-judge/src/verify-similarity-output.ts`, `services/content-similarity-judge/src/read-prepared-pairs.ts`
  - `tools/check-publication/src/python-owned-ledger-projections.ts`
  - `backend/tests/contracts/test_story_similarity_pair_verdict.py`, `backend/tests/contracts/test_story_similarity_threshold_history_row.py`, `backend/tests/contracts/test_panel_queries.py`, and the TypeScript test that covers the runner report after Row #7
  - `docs/architecture/contracts/schemas.md`, `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - Before dispatch, re-derive this list with a search for `verdict_swapped` and `canary_answers` across `services`, `backend`, `tools`, `frontend` and `docs`, and add any file it finds.
- **Acceptance gates:**
  - Local: lint and type checks for the touched Python and TypeScript; the smallest selection of the contract tests above (gate guide: `docs/how-to/run-the-gates.md`).
  - CI: the merge candidate once, including the publication-column test that holds `python-owned-ledger-projections.ts` in step with the Pydantic models.
- **Oracle:** An in-memory row written by the current contract still validates, and a row carrying the new cells validates; the Python and TypeScript contracts and the publication projection list the same new columns. It cannot show that any writer produces a valid reason.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 1.1 | `pair-verdicts` gets nullable `verdict_reason` and `verdict_swapped_reason` (one per order), ASCII text, null on YES readings and whenever the reason is off. | Fowler, Andre |
| 1.2 | `threshold-history` gets one nullable `canary_reasons`: a JSON object keyed by canary id holding `[forward_reason, swapped_reason]`, either may be null. `canary_answers` keeps its six cells. | Fowler |
| 1.3 | The runner report carries the same `canary_reasons` text, because the collecting job builds the night's row from runner reports. | Fowler |
| 1.4 | A reason is plain text, at most the configured character cap, from a closed ASCII charset; the contract validator re-checks length and charset on read. The cap is the config value from Row #2, never a literal here. | Andre |
| 1.5 | Version stamps and one-line changelog entries ship in this row (`CLAUDE.md` section 10); an absent cell reads as null, so no migration is needed. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1.a | A seventh cell inside `canary_answers` | The Python and TypeScript validators accept exactly six cells, so older rows need a two-length read. | One dual-length reader on each side and its tests. | Fowler |
| 1.b | Reuse the two null margin cells for text | Changes a cell's meaning; pre-chat rows may hold real margins (not checked). | A check of the oldest rows' margin cells, then a breaking-change migration. | Fowler |
| 1.c | A third ledger of reasons | A registry entry, contract, loader, compaction declaration and explorer consent for text a reader wants beside its verdict. | The documented one-text-on-the-row choice reversed. | Fowler |

## 3. Row #2 - Ship the reason request dark

### Row #2 - Ship the reason request dark

- **Scope:** The judge asks for a reason on NO and UNCLEAR, parses and validates it, and fills the Row #1 cells, all behind a config flag that ships off.
- **Files touched:**
  - `config/prompts/compare-articles.txt`, `config/judges/content-similarity-judge.json`
  - `services/content-similarity-judge/src/read-similarity-config.ts`, `services/content-similarity-judge/src/read-chat-verdict.ts`, `services/content-similarity-judge/src/derive-similarity-reading.ts`, `services/content-similarity-judge/src/score-chat-pair.ts`, `services/content-similarity-judge/src/score-prepared-pairs.ts`, `services/content-similarity-judge/src/reduce-similarity-night.ts`
  - `services/content-similarity-judge/test/score-prepared-pairs.test.ts`, `services/content-similarity-judge/test/settle-similarity.test.ts`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`, `docs/concepts/config/` page for the judge knobs (find it by searching for `bounded_thinking`)
  - Re-derive with a search for `VERDICT_JSON_SCHEMA`, `similarityBoundedReading` and `similarityReadingStamp` before dispatch.
- **Acceptance gates:**
  - Local: lint, type check and the focused judge tests; the model path uses the recorded-response boundary, never the network (`CLAUDE.md` Guardrail #7).
  - CI: the merge candidate once.
- **Oracle:** With the flag off, the request body, grammar digest and prompt digest are byte-identical to the current ones and every reason cell is null; with it on, a recorded response with a valid reason fills the cells, and a recorded response with a reason over the cap, outside the charset or on a YES is refused as a whole reading. It cannot show that the pinned llama-server enforces the cap; Row #3 does.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 2.1 | Reason only when the verdict is NO or UNCLEAR; both orders; canaries and drawn pairs use the same request. | Andre |
| 2.2 | Schema: a YES object with only `verdict`, or a NO/UNCLEAR object with `verdict` then `reason`. The verdict is decoded first, so the reason cannot influence it. | Andre |
| 2.3 | The cap is `judge.explanation.max_chars` (config, validated by the TypeScript settings schema from Row #7) with the on/off switch `judge.explanation.enabled`, default off. The prompt asks for one short plain sentence of at most about twenty words; the grammar length bound is what enforces the cap. | Andre |
| 2.4 | The request token limit adds the worst-case reason bytes derived from `max_chars`, because `readChatVerdict` refuses any reply whose finish reason is not a normal stop and a limit set too low would lose the verdict itself. | Andre |
| 2.5 | A reply that fails the schema, the charset or the cap is refused whole; a partial reason is never salvaged. | Andre |
| 2.6 | Reasons never reach the threshold fit, another prompt, a file path, a shell argument or a fetch (Guardrail #11); the validator, not the prompt, is the control. | Andre, Fowler |
| 2.7 | Enabling the flag changes `prompt_digest` and `grammar_digest` and bumps `judge_policy_version`; the version constant moves in the same change that makes the request differ. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 2.a | Reason before verdict | The reason could change the verdict. | A paired measurement of verdict change, per Row #3. | Andre |
| 2.b | Reason only when the two orders disagree | The disagreement is known only after the second call, so the first order has no reason. | A third call for the first order on disagreement. | Andre |
| 2.c | UNCLEAR only | A wrong NO is the error an operator most needs to audit. | None beyond a smaller cost; reversible by config. | Andre |

## 4. Row #3 - Measure the reason and enable it

### Row #3 - Measure the reason and enable it

- **Scope:** Run the old and new request on the same inputs, record the result on the page that owns the judge budget, and flip the flag only if the measurement passes.
- **Files touched:**
  - `config/judges/content-similarity-judge.json`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:**
  - Observation, not a merge gate: the operator-only `judge-reasons-measurement.yml` workflow runs on a stock hosted runner, using the selected runtime release and configured judge weights. It freezes all canaries and a bounded sample from one named prepared draw before predictions, captures both orders with old request twice and new request once, and records flips, refusals, missing readings, completion tokens and wall seconds by baseline verdict. Separate long-answer pressure probes retain raw answers. Results are short-retention artifacts, never committed run data.
  - Local: the harness type-checks and its focused behavior tests pass; workflow lint checks parsing, never workflow-file content tests.
  - Delivery: merge the harness first, dispatch it, then record the measured result in a separate documentation change. Do not enable explanations or decide history carry-over as part of the measurement.
- **Oracle:** Pass means zero canary verdict changes and drawn-pair verdict changes within the difference between the two old-request runs, with the grammar cap holding on a prompt that asks for a long answer. It cannot show that a reason is correct; a person reads a sample of reasons against their verdicts. The sample is small and the noise floor can be wider than a small real shift, so a pass is evidence, not proof.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 3.1 | The extra cost is an estimate until this row measures it; the doc records the measured value with its baseline and the shard time budget it was compared to. | Andre, Fowler |
| 3.2 | Whether earlier threshold history carries across the new `judge_policy_version` is decided by a person here, from the measurement. | Person (ESCALATE) |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 3.a | Running live inference as a merge gate | A live run is a side effect a deterministic gate cannot repeat. The separate manual measurement is not a gate. | The operator-only workflow costs its measured runner minutes; results expire as artifacts. | Fowler |
| 3.b | A model grading the reasons | Another unaudited model output in the loop. | A second judge and its own evaluation. | Andre |

## 5. Row #4 - Console shows the canary reason

### Row #4 - Console shows the canary reason

- **Scope:** The canary detail panel shows the stored reason for a non-YES reading, labelled as a model-written note.
- **Files touched:**
  - `frontend/src/lib/console/queries/judgement.ts`, `frontend/src/lib/console/judge-canaries.ts`, `frontend/src/routes/console/judgement/JudgeCanaryDetails.svelte`
  - `frontend/tests/console-judgement-nothings.spec.ts`, `frontend/tests/console-judge-visual-trial.spec.ts`
  - `docs/concepts/design-system.md` only if a new component is needed; otherwise none.
  - Re-derive by searching `frontend` for `canary_answers` and `JudgeCanaryDetails`.
- **Acceptance gates:**
  - Local: type check and the smallest selection of the two console specs; the field-set and vocabulary tests if a frontend copy of a contract changes.
  - Published site: integrated smoke on the Judgement page and one cross-page navigation; the page still renders when `canary_reasons` is absent or empty; no new console errors or 404s; review the detail against `docs/concepts/design-system.md`.
- **Oracle:** An in-memory row with and without `canary_reasons` renders the reason as escaped plain text or nothing, never as markup or a link. It cannot judge whether the wording helps a reader; a person looks at the panel.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 4.1 | Show the reason as escaped plain text with the label "model note, unchecked"; never auto-link. | Andre |
| 4.2 | The query adds `canary_reasons` to the existing history columns; no new query. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 4.a | Show drawn-pair reasons in the console now | The stored reasons exist after Row #3; the console view of a drawn pair needs a design of its own. | A separate design row once reasons exist. | Fowler |

## 6. Row #5 - Stop writing the unread columns

### Row #5 - Stop writing the unread columns

- **Scope:** The nightly row writes null for the columns in Table E and the contract no longer insists on their coherence checks.
- **Files touched:**
  - `services/content-similarity-judge/src/settle-similarity.ts`, `services/content-similarity-judge/src/build-similarity-threshold-row.ts`, `services/content-similarity-judge/src/reduce-similarity-night.ts`, `services/content-similarity-judge/src/declare-similarity-threshold-row.ts`, `services/content-similarity-judge/src/select-threshold-evidence.ts`
  - `backend/idhazh/contracts/story_similarity_threshold_history_row.py`, `backend/idhazh/contracts/story_similarity_draw_sampling.py`
  - `backend/tests/contracts/test_story_similarity_threshold_history_row.py`, `services/content-similarity-judge/test/settle-similarity.test.ts`, `services/content-similarity-judge/test/replay-threshold-advice-cli.test.ts`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - Re-derive by searching the names in Table E across `services`, `backend`, `tools`, `frontend` and `docs`.
- **Acceptance gates:**
  - Local: lint, type check and the focused settlement and contract tests.
  - CI: the merge candidate once.
- **Oracle:** A night settled without the Table E values still validates and the learned thresholds it writes equal those of the same inputs settled with them; a row that does carry them still validates. It cannot prove no private explorer query reads a Table E column; the search found none in committed config, frontend or workflows.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 5.1 | The two coherence checks that read `move` and the check that reads `merge_floor_support` accept null; `merge_floor_support`'s own validators still run when it is present. | Fowler |
| 5.2 | The runner report keeps `pairs_timed_out` and the decode-seconds readings: they are scratch instrument readings the collecting job sums; only the ledger copies stop. | Fowler |
| 5.3 | The page's column table and the "lightly sampled ends" bullet drop the retired columns in this row, not later. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 5.a | Delete in one step | Yesterday's rows carry values and the strict schemas refuse unknown names. | A single change that holds both the writer and the read-side migration; larger and harder to revert. | Fowler |
| 5.b | Keep the tail counts as an alarm | The page calls them an alarm, but nothing reads them. | A named alert that reads them. | Fowler |

## 7. Row #6 - Stop declaring the unread columns

### Row #6 - Stop declaring the unread columns

- **Scope:** Remove the Table E columns from the Python and TypeScript contracts and the publication projection, and keep older rows readable.
- **Files touched:**
  - `backend/idhazh/contracts/story_similarity_threshold_history_row.py`, `services/content-similarity-judge/src/declare-similarity-threshold-row.ts`, `tools/check-publication/src/python-owned-ledger-projections.ts`
  - `backend/tests/contracts/test_story_similarity_threshold_history_row.py`, `services/content-similarity-judge/test/settle-similarity.test.ts`, `services/content-similarity-judge/test/replay-threshold-advice-cli.test.ts`
  - `docs/architecture/contracts/schemas.md`, `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - Re-derive by searching Table E names.
- **Acceptance gates:**
  - Local: lint, type check and the focused contract tests.
  - CI: the merge candidate once, including the publication-column test.
- **Oracle:** An in-memory row written by the Row #5 build (with Table E values) and one written before it both validate in the Python and TypeScript readers, and a row with a misspelled column still fails. It cannot cover every row already filed; it covers the shape of both generations.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 6.1 | Older rows are read through the repository's named-retired-key helper (`without_retired_keys`) on the Python side and an equivalent named drop on the TypeScript side; no helper that filters to the declared fields, which would turn strict reading into ignoring. | Fowler |
| 6.2 | One-line changelog entry; the changelog keeps at most five entries and a pointer to git. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 6.a | Rewrite filed archives | Ordinary repacking drops the columns from current files; history stays in git. | A one-off rewrite and a history-rewrite permission this plan does not hold. | Fowler |

## 8. Row #7 - Own the runner report and judge settings in TypeScript

### Row #7 - Own the runner report and judge settings in TypeScript

- **Scope:** The runner report and the judge's settings and canary declarations have one TypeScript declaration each, and their Python declarations and tests are deleted.
- **Files touched:**
  - TypeScript: `services/content-similarity-judge/src/declare-similarity-runner-row.ts`, `services/content-similarity-judge/src/verify-similarity-output.ts`, `services/content-similarity-judge/src/read-similarity-config.ts`, and the TypeScript test that holds the runner report's cases (add it to `services/content-similarity-judge/test/` if none covers them).
  - Delete: `backend/idhazh/contracts/story_similarity_runner_report.py`, `backend/idhazh/contracts/knobs/content_similarity_judge.py`, `backend/tests/contracts/test_story_similarity_runner_report.py`, `backend/tests/support/config.py` (only its canary helper, if nothing else uses the file).
  - Delete only if the checks in Decision 7.2 pass: `backend/idhazh/contracts/content_similarity_judge_evaluation.py`, `backend/tests/contracts/test_content_similarity_judge_evaluation.py`, `backend/idhazh/contracts/knobs/content_similarity_canaries.py`, `backend/tests/contracts/test_content_similarity_canary_config.py`.
  - Edit: `backend/idhazh/contracts/__init__.py`, `backend/idhazh/contracts/story_similarity_diagnostics.py` (it imports `MAX_CANARY_PAIRS` from the canary knob module), the schema-drift test that lists contract stems, `docs/architecture/contracts/schemas.md`, `docs/architecture/contracts/ledger-registry.md`, `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`.
  - Re-derive by searching `StorySimilarityRunnerReport`, `story_similarity_runner_report`, `content_similarity_judge`, `content_similarity_canaries` and `ContentSimilarityEvaluationConfig` across the whole tree.
- **Acceptance gates:**
  - Local: TypeScript type check and the focused judge tests; Python lint and the focused contract tests after the deletions.
  - CI: the merge candidate once.
- **Oracle:** The committed judge settings and canary declaration parse unchanged under the TypeScript schemas, every runner-report case from the deleted Python test exists as a TypeScript case with the same inputs and expected refusals, and the remaining Python suite is green without the deleted modules. It cannot show that no outside script imports a deleted module; the tree search is the only evidence.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 7.1 | Each shape keeps its schema stem and a JSON Schema produced from its TypeScript declaration; a stamp change is not needed because no persisted shape changes. | Fowler |
| 7.2 | The evaluation contract and the canary knob module are deleted only when a TypeScript declaration already covers the same fixtures and `MAX_CANARY_PAIRS` has a new Python home or is no longer needed; otherwise they stay and are listed in the pull request as waiting for Row #8. | Fowler |
| 7.3 | `CLAUDE.md` is not edited (Table B, B8). | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 7.a | Delete the evaluation contract and canary knob unconditionally | Another Python contract imports from them. | Move the shared constant first, in the same change. | Fowler |

## 9. Row #8 - Own the two judge ledgers in TypeScript

### Row #8 - Own the two judge ledgers in TypeScript

- **Scope:** `pair-verdicts` and `threshold-history` are declared once, in TypeScript, and every Python path that derives their schema from the Pydantic models reads the TypeScript declaration instead; the two Pydantic models and the hand-kept column projection are deleted.
- **Ordered delivery:** Stage 1 adds shared native declarations, historical admission and a fixed-command schema/row bridge with drift binding; existing production Python models/routes and service writer schema behavior stay unchanged. Stage 2 switches production consumers per ledger, retaining the Python gardener and physical PyArrow renderer. Stage 3 deletes the Python mirrors, unused helper chain and projections after their coverage has transferred. `holdout-pairs` and its support schemas do not move. Row #8 remains PENDING until all three stages land.
- **Files touched:**
  - Fowler owns the final file list. Before dispatch, the maintainer asks Fowler to derive it by searching the whole tree for `StorySimilarityPairVerdict`, `StorySimilarityThresholdHistoryRow`, `story_similarity_pair_verdict`, `story_similarity_threshold_history_row`, `story_similarity_draw_sampling`, `story_similarity_judge_feedback`, `story_similarity_diagnostics`, `story_similarity_score_pool` and the two ledger names; this plan lists only what is already known:
  - `backend/idhazh/ledger/keys.py`, `backend/idhazh/ledger/paths.py`, `backend/idhazh/ledger/persist.py`, `backend/idhazh/ledger/raw_files.py`, `backend/idhazh/ledger/ledger_files.py`, `backend/idhazh/ledger/stored_output.py`, `backend/idhazh/ledger/live_snapshot.py`, `backend/idhazh/ledger/day_removal.py`, `backend/idhazh/ledger/published_columns.py`, `backend/idhazh/gardener/tasks/compaction.py` and the compaction period modules.
  - `tools/check-publication/src/python-owned-ledger-projections.ts`
  - `packages/common-contracts/src/` (the new zod declarations and their registry entries)
  - `backend/tests/ledger/test_arrow_schema.py`, `backend/tests/ledger/test_nested_door_folder.py`, `backend/tests/contracts/test_panel_queries.py`, the two Pydantic contract tests, and the frontend copies in `frontend/src/lib/console/queries/judgement.ts` with the field-set and vocabulary tests.
  - `docs/architecture/contracts/ledger-registry.md`, `docs/architecture/contracts/persistence.md`, `docs/architecture/contracts/schemas.md`, `docs/architecture/what-still-runs-in-python.md`, `docs/architecture/publishing/ledger-compaction.md`.
- **Acceptance gates:**
  - Local: Python and TypeScript lint and type checks; the focused ledger, compaction and contract tests; the frontend field-set and vocabulary tests.
  - CI: the merge candidate once.
  - Observation, not a merge gate: after merge, read the next scheduled gardener wake and the next live-telemetry run for these two ledgers. Open `state/compact/content-similarity-judge/{pair-verdicts,threshold-history}/daily/YYYY/MM/DD.parquet` and each ledger's `index/{daily,monthly,yearly}.json`; on the live branch open `state/live/index.json` and the named `state/live/content-similarity-judge/{pair-verdicts,threshold-history}/YYYY/MM/DD.parquet`. Revert the affected stage if an output differs from the replay oracle's expectation.
- **Oracle:** Compare CURRENT Python-owner compaction with NEW TypeScript-owner compaction of identical named inputs using the same Python physical renderer and engine version. Freeze `written_at_ms`, writer/row identity, covers, `built_from` and Parquet writer version. Compare exact newly rendered compact bytes, published column names/order/types and settle keys, not equality to obsolete committed historical output bytes. Include `state/compact/content-similarity-judge/pair-verdicts/daily/2026/12/18.parquet` and `state/compact/content-similarity-judge/threshold-history/daily/2026/12/18.parquet`, an old-layout day and a current-layout day for each ledger. Both pre-Row #6 and post-Row #6 files must read, including the two layouts sharing `2026-12-21`. A missing current-layout day may be constructed in `tmp_path` from a current validated model and an authentic existing fixture; identify it as constructed, not committed. Record the engine version without pinning it. Stop on a difference and report the first differing column or byte range. It cannot cover days the repository no longer holds, and it cannot show the explorer renders the same rows; the consumer-cutover stage supplies one console and explorer smoke.
- **Decisions:**

| # | Decision | Authority |
| --- | --- | --- |
| 8.1 | The precedent is the planner family: a zod row contract in `packages/common-contracts`, a registry entry, planner-style maintenance through the TypeScript command, and publication checking through the TypeScript validator. | Fowler |
| 8.2 | The per-ledger or family-wide switch is Fowler's call inside the row, driven by the replay oracle; it must keep `holdout-pairs` reading and writing exactly as today. | Fowler |
| 8.3 | Old rows stay readable; the planner family's current-only rule does not apply (`CLAUDE.md` section 10). | Fowler |
| 8.4 | The Python declarations are deleted in the same change that switches the last Python reader, never before. | Fowler |

- **Rejected alternatives:**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 8.a | Move ownership before the reasons and column rows | Each of those rows would then be built on a path not yet proven on the real files, and the feature waits behind the largest row. | Reorder Row #8 first; it saves the dual Python and TypeScript edits in Rows #1, #5 and #6. | Fowler |
| 8.b | Keep a Python mirror for compaction | Two declarations that must agree is what this row removes. | A drift test per ledger, kept for good. | Fowler |

## 10. Table E - Columns retired from `threshold-history`

Table E - Written, never read (searched across `services`, `backend`, `tools`, `frontend`, `config` and workflows; only the writer, the contract, tests and the publication projection name them)

| ID | Column group | Why it is not read |
| --- | --- | --- |
| E1 | `above_upper_pairs_available`, `above_upper_pairs_usable`, `above_upper_same_story_estimated`, `below_lower_pairs_available`, `below_lower_pairs_usable`, `below_lower_different_story_estimated` | Documented as an alarm; no reader or alert exists. |
| E2 | `lower_move`, `upper_move` | The step is derivable from before and after; only a coherence check reads it. |
| E3 | `lower_pull_spread`, `upper_pull_spread` | A copy of the configured pull spread; only a validator reads it. |
| E4 | `pairs_timed_out`, `decode_seconds_total`, `decode_seconds_slowest_runner` | Runner instrument readings; the per-pair cost is read from `pair-verdicts` and `task-performance`. |
| E5 | `merge_floor_support` | Computed from the window each night and validated on write; never read back. |

Left alone on purpose: `scorer_model`, `cosine_weight`, `judge_policy_version` (history is filtered by scorer and meaning), the fit memory columns the fitter reads, `upper_fit_evidence`, and every column a console query selects.
