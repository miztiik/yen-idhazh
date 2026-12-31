# Measure and set the story fold line

**Last Updated**: 2026-12-30

**Level**: 5 - stored judge rows, the judge prompt and model, and the published fold line.

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## Section 0 - Operating contract

Table A - Contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Choose the fold line and the judge model from evidence on real pairs: fewer wrong folds without losing many real repeats. |
| A2 | Hard scope - in | Replay publishing's score on past pairs; compare five 9B to 12B judges on same-or-different answers with reasons; a tabbed local report with blind rulings; store publishing's score; the judge asks once, near the line; a person sets the line. |
| A3 | Hard scope - out | Table B. |
| A4 | ESCALATE triggers | Table C. |
| A5 | Chosen strategy | Measure on publishing's own score, then change one setting by hand (Andre; contracts per Fowler). |
| A6 | Execution | `autonomous orchestrator per docs/how-to/execute-a-plan.md. Parallel N = 4.` Models run only on disposable CI. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Changing the name, number and date rules; a trained second-stage matcher | Repeats those rules block stay unfolded | The one-line arm wins in Row 1 and the Row 3 rulings agree |
| B2 | Changing what counts as the same event (reactions and later updates count) | Borderline pairs stay a matter of definition | A new definition; judge history restarts |
| B3 | Topic-tree judge questions | They keep two readings and their runner time; some stay unasked on busy nights | A separate runner-budget change |
| B4 | Removing the learned lower line | The console keeps a line that reports not enough evidence | A console clean-up |
| B5 | A floor that moves by itself | A person edits the line | A fitted line stable for weeks plus a check on grouped folds |

Table C - ESCALATE triggers

| ID | Trigger |
| --- | --- |
| C1 | Replayed plain similarity differs from the stored value beyond the tolerance on a day's pairs: the recomputed score cannot be trusted. Price storing it at publish time. |
| C2 | A named model cannot close bounded thinking on CI. No model swap and no thinking-off fallback without saying so. |
| C3 | The judge model or the line value is ready to choose: present the report and stop. |
| C4 | Fetched text would reach anything but the model prompt, the escaped report or a prefixed, escaped log line, or a model destination other than the configured loopback. |
| C5 | A job is projected past its time limit: add slices; never drop cases. |

## Section 1 - Status Reckoner

Table D - Work order

| ID | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| D1 | 1 | Replay past days on publishing's score | - | A | DONE | fold-row1-replay | - | general-purpose |
| D2 | 2 | Compare five judges on near-line pairs | - | A | DONE | fold-row2-judges | - | general-purpose |
| D3 | 3 | Report, blind rulings and model pick | 2 | C | IN-FLIGHT | fold-row3-report | - | general-purpose |
| D4 | 4 | Store publishing's score on drawn pairs | - | A | DONE | fold-row4-score | - | general-purpose |
| D5 | 5 | Judge asks once: same or different | 3, 4 | D | PENDING | - | - | - |
| D6 | 6 | Draw 290 of 300 pairs around the line | 5 | E | PENDING | - | - | - |
| D7 | 7 | Set the fold line by hand | 3 | D | PENDING | - | - | - |
| D8 | 8 | Nightly judge on Qwen3.8 while research continues | - | F | DONE | fold-judge-swap | - | general-purpose |
| D9 | 9 | Comparison report with charts, reason buckets and analysis | 3 | F | DONE | fold-report-v2 | - | general-purpose |

### Row #1 - Replay past days on publishing's score

- **Scope:** For named past days, compute publishing's score for every judged pair and the folds each line value would make (Level 3).
- **Files touched:**
  - `config/cluster-stories/line-replay.json`
  - `services/cluster-stories/src/declare-line-replay.ts`
  - `services/cluster-stories/src/replay-story-lines-cli.ts`
  - `services/cluster-stories/test/replay-story-lines.test.ts`
  - `services/content-similarity-judge/src/list-judged-pairs-cli.ts`
  - `tools/check-config/src/checks/check-service-settings.ts`
  - `.github/workflows/story-line-replay-throwaway.yml` (disposable branch only)
- **Acceptance gates:** Local: type checks, the config check and the new test on small recorded vectors. CI: one job per named day, at most 8 at once, each uploading per-pair scores and per-line folds.
- **Oracle:** Every judged pair's recomputed plain similarity equals its stored `cosine` within the tolerance, or its day is listed and left out. Cannot settle what each publishing run saw: a run rescales over the articles present at that time.

Table E - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| E1 | Line values 0.82 to 0.92 in steps of 0.01, two arms: today's recipe with `floor_min` at the line; one line on plain similarity that every pair in a card must clear (no rescaling and no name, number, date or title checks) | Andre |
| E2 | Every variant is a whole recipe that passes the recipe checks: `veto_full_ceiling` rises with the line where the checks require it; the one-line arm sets `hubness_weight` and both anchor ceilings to 0 | [Recipe checks](../services/cluster-stories/src/declare-cluster-settings.ts) |
| E3 | The config holds `days`, `line_values` and `similarity_tolerance`; days are named, never listed from disk | CLAUDE.md Guardrail #12 |
| E4 | Judged pairs are read from the ledger into one named file the replay reads; output per day is each pair's plain and publishing score, whether each variant puts it in one card, and each variant's folded-card count | [Layer boundaries](../CLAUDE.md) |

Table F - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| F1 | Store the score from now on and wait | Past days already hold the evidence | Weeks of nightly draws before enough near-line pairs exist | Fowler |

### Row #2 - Compare five judges on near-line pairs

- **Scope:** Extend the comparison harness from pull request #2951 to five models answering YES or NO with a reason, one order per pair, with live logs (Level 5, trial only).
- **Files touched:**
  - `config/judges/content-similarity-canary-matrix.json`
  - `config/prompts/compare-articles-same-or-different.txt`
  - `services/content-similarity-judge/src/declare-canary-matrix.ts`
  - `services/content-similarity-judge/src/stage-canary-matrix-cli.ts`
  - `services/content-similarity-judge/src/select-canary-matrix-cli.ts`
  - `services/content-similarity-judge/src/measure-canary-matrix-cli.ts`
  - `services/content-similarity-judge/src/prove-matrix-thinking.ts`
  - `services/content-similarity-judge/src/read-canary-matrix.ts`
  - `services/content-similarity-judge/test/canary-matrix-contract.test.ts`
  - `services/llama-serving/src/declare-serving-api.ts`
  - `services/llama-serving/src/create-serving-app.ts`
  - `services/llama-serving/src/create-serving-client.ts`
  - `services/llama-serving/src/native-transport.ts`
  - `services/llama-serving/test/serving-api.test.ts`
  - `services/llama-serving/package.json`
  - `services/llama-serving/bun.lock`
  - `.github/workflows/similarity-canary-matrix-throwaway.yml` (disposable branch only)
- **Acceptance gates:** Local: type checks and the named tests, no model run. CI: thinking proof for each model, then, once Row 1's near-line pairs exist, a matrix of 5 models x 4 slices, at most 8 jobs at once, fail-fast off, artifacts uploaded even on failure.
- **Oracle:** Every model and case slot ends accepted, invalid, timeout or transport error, and a failed slot keeps the text streamed before it failed. Cannot settle which model is right.

Table G - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| G1 | Models: `gemma-4-12b-it-qat-ud-q4-k-xl`, `qwen3.8-9b-q5km-distill`, `ornith-1.5-9b-q4km-thinking`, `qwen3.5-9b-kimi-k3-distilled-q4km`, `deepseek-v4-pro-qwen3.5-9b-q4km` | Operator requirement |
| G2 | Answers are YES or NO. The trial prompt drops the UNCLEAR rule and example, and asks for NO unless the two summaries show the same event | Operator requirement |
| G3 | Every answer, YES and NO, carries a reason of at most 140 characters, verdict written first | Operator requirement |
| G4 | One order per pair, picked by a hash of the pair, the same for every model | Andre; [random order works at scale](https://arxiv.org/abs/2306.05685) |
| G5 | Cases: the 10 YES and NO known-answer pairs and 200 pairs with a publishing score of 0.80 to 0.92, picked by hash from Row 1; summaries only, as the judge sees them | Andre |
| G6 | 128 thinking tokens for every model | [Judge benchmark](../docs/reference/benchmarks/what-the-similarity-judge-answers-across-runners.md) |
| G7 | Stream each reply through the serving API (`stream: true`) and print thinking and answer text to the Actions console as it arrives, each line prefixed and passed through `escapeWorkflowData`; parse events with `eventsource-parser`; print every decoded reply | Operator requirement; CLAUDE.md Guardrails #8 and #11 |
| G8 | 20 jobs, at most 8 at once; they queue while the content refresh holds runners | GitHub limit of 20 jobs at once |

Table H - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| H1 | Keep both orders | It doubles job time for a signal no longer wanted | About twice the runner hours | Operator requirement |
| H2 | Add the Qwen3.5 9B base preset | Its two distills, Kimi-K3 and DeepSeek, are in the set | 4 more jobs | Operator requirement |

### Row #3 - Report, blind rulings and model pick

- **Scope:** One versioned, tabbed local HTML report where a person rules on pairs, and a rule that picks the judge (Level 3).
- **Files touched:**
  - `services/content-similarity-judge/src/render-canary-matrix-report.ts`
  - `services/content-similarity-judge/src/render-canary-matrix-report-cli.ts`
  - `services/content-similarity-judge/src/render-report-parts.ts`
  - `services/content-similarity-judge/src/render-report-score-tabs.ts`
  - `services/content-similarity-judge/src/render-report-ruling-tab.ts`
  - `services/content-similarity-judge/src/render-report-evidence-tabs.ts`
  - `services/content-similarity-judge/src/canary-matrix-report.css`
  - `services/content-similarity-judge/src/canary-matrix-report-client.js`
  - `services/content-similarity-judge/src/read-canary-report.ts`
  - `services/content-similarity-judge/src/summarize-canary-report.ts`
  - `services/content-similarity-judge/src/read-canary-answers.ts`
  - `services/content-similarity-judge/src/resolve-pair-truth.ts`
  - `services/content-similarity-judge/src/queue-canary-rulings.ts`
  - `services/content-similarity-judge/src/estimate-fold-lines.ts`
  - `services/content-similarity-judge/src/score-canary-matrix.ts`
  - `services/content-similarity-judge/src/declare-canary-report.ts`
  - `services/content-similarity-judge/src/declare-canary-matrix.ts`
  - `services/content-similarity-judge/src/read-published-sides.ts`
  - `config/judges/content-similarity-canary-matrix.json`
  - `services/content-similarity-judge/test/render-canary-matrix-report.test.ts`
  - `docs/how-to/evaluate-content-similarity-judge.md`
  - `docs/architecture/contracts/schemas.md`
  - `docs/reference/benchmarks/which-judge-matches-ruled-same-event-pairs.md`
- **Acceptance gates:** Local: renderer test with missing, invalid and hostile text, escaped and offline; browser check of tabs, ruling export and a half-finished run. Review with Susan before merge. CI: type check and test.
- **Oracle:** Every number on the Overview and Line tabs recomputes from the rows on the Cases tab and the rulings. Cannot settle whether a ruling is right.

Table I - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| I1 | `report-<UTC time>-<run id>.html` under `backend/var/similarity-comparison/`, never overwritten; one index file keeps the last 20 run summaries for the History tab | CLAUDE.md section 2 and Guardrail #12 |
| I2 | Tabs: Overview, Line, Rulings, Cases, Reasons, Progress, History; inline script and style, no network | Operator requirement |
| I3 | The Progress tab shows done, failed and pending per model and slice from whatever artifacts exist, so a running matrix can be read | Operator requirement |
| I4 | Rulings are blind: title, time and summary first, model answers only after a ruling; Same, Different or Skip; exported as `rulings.json` (pair key and ruling), which the scorer reads by name | Andre |
| I5 | Rulings queue: every pair that folds at any replayed value under the rules arm, except those all five judges call the same; heaviest weight first, a hash breaking ties; at most 60; pairs the five never read are included with their published title and summary. Why a pair is queued is not shown before its ruling, and each card says how wide the share-wrong range at today's line is once it and the pairs before it are ruled. A few heavy pairs carry most of that range | Andre |
| I6 | Line tab per value and arm: folds, wrong folds, repeats folded. A pair's truth is its ruling, else the five judges' unanimous answer, else unknown, and every number it affects is shown as a range (counted same and counted different); a pair the five never read takes the nightly verdict in both orders; weighted by its chance of being judged and picked. Falling back to the nightly verdict would let Gemma decide its own disagreements | Andre |
| I7 | The Reasons tab groups NO reasons by keyword rules in config: number, who, where, when, separate action, other | Operator requirement |
| I8 | The current judge stays unless another model gets at least 4 more ruled pairs right and passes the planted-instruction case | Andre |
| I9 | Rerun the revised prompt on Gemma, Qwen3.8 and Ornith over the ruled pairs and known cases, and report it beside the old prompt | Operator requirement |

Table J - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| J1 | A model writes the report commentary | Its claims would need their own check | A validated commentary task | Operator requirement |

### Row #4 - Store publishing's score on drawn pairs

- **Scope:** The draw reply, draw CSV and pair row carry publishing's score beside the plain similarity (Level 5, additive).
- **Files touched:**
  - `packages/common-contracts/src/similarity-judge/pair-row.ts`
  - `packages/common-contracts/test/similarity-pair-contract.test.ts`
  - `services/cluster-stories/src/declare-cluster-contracts.ts`
  - `services/cluster-stories/src/draw-story-pairs.ts`
  - `services/content-similarity-judge/src/declare-cluster-draw.ts`
  - `services/content-similarity-judge/src/declare-similarity-pair-row.ts`
  - `services/content-similarity-judge/src/read-prepared-pairs.ts`
  - `services/content-similarity-judge/src/write-similarity-preparation-bytes.ts`
  - `services/content-similarity-judge/test/similarity-pair-csv-contract.test.ts`
  - `services/content-similarity-judge/test/owned-cluster-draw.test.ts`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:** Local: type checks and the named tests, including old rows reading back with no score. CI: full suite.
- **Oracle:** A drawn pair's stored score equals the cluster scorer's value for the same window, and the two hand-written draw shapes agree on a non-empty draw. Cannot settle what a publishing run saw.

Table K - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| K1 | New nullable `rescaled_score` on the draw reply, draw CSV and pair row; `similarity_score` keeps its meaning; new version and changelog line; old rows read null | Fowler; CLAUDE.md section 10 |
| K2 | Correct the doc sentence that says the draw uses the grouping's arithmetic | Andre |

Table L - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| L1 | Overwrite `similarity_score` with publishing's score | It changes the meaning of every past row | A read-side migration of all history | Fowler |

### Row #5 - Judge asks once: same or different

- **Scope:** The nightly judge reads each pair once, answers YES or NO with a reason on NO, on the picked model (Level 5).
- **Files touched:**
  - `config/prompts/compare-articles.txt`
  - `config/judges/content-similarity-judge.json`
  - `config/judges/content-similarity-canaries.json`
  - `packages/common-contracts/src/similarity-judge/pair-row.ts`
  - `packages/common-contracts/src/similarity-judge/canaries.ts`
  - `packages/common-contracts/src/similarity-judge/admit-row.ts`
  - `packages/common-contracts/test/similarity-pair-contract.test.ts`
  - `services/content-similarity-judge/src/derive-similarity-reading.ts`
  - `services/content-similarity-judge/src/score-chat-pair.ts`
  - `services/content-similarity-judge/src/score-prepared-pairs.ts`
  - `services/content-similarity-judge/src/verify-similarity-output.ts`
  - `services/content-similarity-judge/src/read-prepared-pairs.ts`
  - `services/content-similarity-judge/src/write-similarity-preparation-bytes.ts`
  - `services/content-similarity-judge/src/declare-similarity-pair-row.ts`
  - `services/content-similarity-judge/src/match-similarity-returns.ts`
  - `services/content-similarity-judge/src/measure-similarity-sample.ts`
  - `services/content-similarity-judge/src/measure-similarity-probability.ts`
  - `services/content-similarity-judge/src/select-threshold-evidence.ts`
  - `services/content-similarity-judge/src/replay-similarity-proposal.ts`
  - `services/content-similarity-judge/src/declare-similarity-runner-row.ts`
  - `services/content-similarity-judge/src/prepare-similarity.ts`
  - `services/content-similarity-judge/test/score-prepared-pairs.test.ts`
  - `services/content-similarity-judge/test/similarity-runner-contract.test.ts`
  - `frontend/src/lib/console/judge-pair-evidence.ts`
  - `frontend/src/lib/console/judge-canaries.ts`
  - `frontend/src/lib/console/queries/judgement.ts`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - `docs/concepts/config/content-similarity-judge.md`
- **Acceptance gates:** Local: type checks and the named tests, including old two-order rows. Browser check of the Judgement page with old and new rows. CI: full suite.
- **Oracle:** A drawn pair holds one verdict, its order and, on NO, a reason, and settlement counts it. Cannot settle accuracy.

Table M - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| M1 | Prompt: the picked trial prompt, with a reason on NO only; the answer format offers YES and NO | Andre |
| M2 | One reading in hash order: new `reading_order` (`as_filed` or `swapped`); `verdict_swapped` stays empty and `readings_agree` false; under the new judge policy every reader treats a row with a verdict as usable | Fowler |
| M3 | `explanation.enabled` is true at 140 characters | Operator requirement |
| M4 | The known-answer set drops its 4 UNCLEAR cases; the contract requires YES and NO cases and still reads UNCLEAR ones | Operator requirement |
| M5 | The time check prices one reading at the slowest single reading Row 2 measured | Fowler |
| M6 | New judge policy date, so history restarts once; Rows 5 and 6 merge before the same nightly run | Fowler |
| M7 | A new model passes its planted topic-tree cases in both orders first; one miss voids that night's tree verdicts | [Topic-tree judging](../docs/architecture/topic-tree-judging.md) |

Table N - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| N1 | Keep UNCLEAR as an unused answer | No real pair was UNCLEAR in both orders | Prompt and answer-format text only | Operator requirement |

### Row #6 - Draw 290 of 300 pairs around the line

- **Scope:** The draw cuts its bands on publishing's score around `floor_min` and spends 290 of 300 pairs there (Level 5).
- **Files touched:**
  - `services/cluster-stories/src/draw-story-pairs.ts`
  - `packages/common-contracts/src/story-draw/declare-story-draw.ts`
  - `packages/common-contracts/test/story-draw-allocation.test.ts`
  - `packages/common-contracts/test/similarity-panel-bindings.test.ts`
  - `packages/common-contracts/src/similarity-judge/pair-row.ts`
  - `packages/common-contracts/src/similarity-judge/history.ts`
  - `config/cluster-stories/presets/initial.json`
  - `services/content-similarity-judge/src/verify-similarity-draw-deal.ts`
  - `services/content-similarity-judge/src/measure-similarity-sample.ts`
  - `services/content-similarity-judge/src/measure-similarity-probability.ts`
  - `services/content-similarity-judge/src/select-threshold-evidence.ts`
  - `services/content-similarity-judge/src/select-advice-evidence.ts`
  - `services/content-similarity-judge/src/advise-similarity-bounds.ts`
  - `services/content-similarity-judge/src/replay-threshold-advice-cli.ts`
  - `services/content-similarity-judge/src/build-holdout-sheet-cli.ts`
  - `services/content-similarity-judge/test/cut-similarity-grid.test.ts`
  - `frontend/src/lib/console/judge-draw.ts`
  - `frontend/src/lib/console/judge-pair-evidence.ts`
  - `frontend/src/lib/console/queries/judgement.ts`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:** Local: type checks and the named tests; browser check of the Judgement page with old and new draws. CI: full suite.
- **Oracle:** On a saved day, 290 of 300 drawn pairs lie within the band half-width of `floor_min` on publishing's score when the pool holds them. Cannot settle sparse days, where unspent pairs stay unspent.

Table O - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| O1 | `pair_budget` 300 and bucket weights 3, 2, 3, 290, 2; the band half-width stays | Operator requirement |
| O2 | Bands are cut on `rescaled_score`; the sampling declaration gets a new version and the console reads both | Fowler |
| O3 | One function returns the score a row was cut on; every reader that compares a score with a band or line uses it | Fowler |

Table P - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| P1 | Zero weight for the other buckets | Draw settings require positive weights | A draw-settings contract change | Fowler |

### Row #7 - Set the fold line by hand

- **Scope:** A person picks `floor_min` from the Line tab and the rulings (Level 3).
- **Files touched:**
  - `config/cluster-stories/presets/initial.json`
  - `docs/architecture/publishing/autotune-content-similarity.md`
- **Acceptance gates:** Local: config check. CI: rebuild a saved day at the new value and compare its folds with the replay. Then read the fold count of the first scheduled digest.
- **Oracle:** The rebuilt day's folds equal the replay's folds for that value. Cannot settle how future news days behave.

Table Q - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| Q1 | The value with the fewest wrong folds that does not lose many real repeats; a person chooses it | Operator requirement |
| Q2 | If the one-line arm wins (its extra folds are right at least as often as those it loses, rulings agree, no new wrong card of three or more, past false joins stay split), stop: removing the rules is its own plan | Andre |

Table R - Rejected alternative

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| R1 | Take the value from the judge's fit on plain similarity | It is a different score from the one `floor_min` compares | Nothing to run, and the value would be wrong | Andre |

### Row #8 - Nightly judge on Qwen3.8 while research continues

- **Scope:** Point the nightly judge at `qwen3.8-9b-q5km-distill`; prompts unchanged (Level 3).
- **Acceptance gates:** CI: every planted topic-tree case passes both ways.
- **Oracle:** The committed judge selection names Qwen3.8. Cannot settle accuracy.

### Row #9 - Comparison report with charts, reason buckets and analysis

- **Scope:** One offline HTML report over several comparison runs: judge, prompt, reason, speed and fold-line charts, blind rulings, and a post-run analysis whose numbers are recomputed (Level 3; takes up J1 with that check).
- **Acceptance gates:** Local: type checks and the report tests, including hostile text, no network, missing data and claim numbers; browser check of both themes, keyboard paths, sealed, half-finished and error states. CI: type check and test.
- **Oracle:** Run 1 alone renders the judges' counts recorded in its readings and the rulings; every analysis number is recomputed. Cannot settle whether a ruling is right.
