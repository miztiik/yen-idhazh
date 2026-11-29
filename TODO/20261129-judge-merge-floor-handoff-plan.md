# Prepare the Judge-to-Assembly merge floor handoff

**Last Updated**: 2026-11-29
**Level**: 5 for the persisted handoff and sampling policy; 3 for the Console readout.

## 0. Operating contract

Table A - Operating contract

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Let the Judge find and retest the lowest supported duplicate line and highest supported different-event line without anyone selecting pairs, assigning event groups or approving nightly advice. Assembly stays unchanged. |
| A2 | Hard scope - in | Versioned local tuning; replay of the automatic decision rule; a backward-compatible draw record; upper sampling around the effective Assembly floor; more draws near the moving lower center; one selected-draw histogram; unattended Judge advice and follow-up sampling. Keep the existing total budget and weights between bands. |
| A3 | Hard scope - out | See Table B. |
| A4 | Chosen strategy | Andre: the Judge supplies the answers and the next digest checks the candidate. Fowler: wire settlement to the next prepare through the existing ledger and receipt, without letting advice change Assembly. |
| A5 | ESCALATE triggers | 1. Pause for a change to the live movement policy or persisted shapes beyond this plan. 2. If the adopted floor cannot fit both bands and the lightly sampled ends, stop that Judge draw with a named reason rather than moving its floor, widths or lower threshold. 3. Pause if the visual-trial retirement changes chart ownership or a change would write an adopted floor. Ordinary evidence gaps lead to a hold and follow-up draw, not a request for operator input. |
| A6 | Execution | Execute per docs/how-to/execute-a-plan.md: one maintainer delegates each row to a nested session; keep parallel N = 1 because rows share the Judge docs and the sampling writer depends on its reader; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. |
| A7 | Documentation | Each row updates the living pages that own the input, output, dates and failure behavior it changes. Record the exact read or test that checks the behavior, and use the plan only to track delivery. Preserve the distinction between advice and the floor Assembly applies. |

Table B - Scope boundaries

| Id | What stays out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Feeding advice directly into Assembly | Nightly advice and sampling can run unattended, but Assembly still uses its configured floor. Repetition of the same Judge shows consistency, not accuracy. | An adoption policy needs a separate approved design, a versioned active floor and a rollback rule. Validate publication separately, counting wrongly merged events and recovered duplicates. This validation is not part of nightly advice. |
| B2 | Changing the lower band's total weight | Favoring its center leaves fewer draws near its edges. | Reconsider the bucket shares only if the lower taper still leaves insufficient usable evidence. At the same total budget, increasing the lower quota takes slots from other buckets. |
| B3 | A replay panel, pool overlay, or rewriting old draws | The Console reports where a real attempt sampled, not what a hypothetical attempt could have sampled. | A separate replay or coverage question with its own denominators and evidence. The existing eligible-pool and drift panel stays independent. |
| B4 | Removing the count rule from the scheduled Judge review | The current live Judge can still wait for more pairs even when offline advice has useful evidence. | Use the comparison in row 2 to decide whether changing the live move rule is justified. Do not introduce a smaller fixed pair quota. |

## 1. Status Reckoner

Table C - Pull requests and outcomes

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Land the local Judge tuning | - | A | DONE | miniature-succotash | - | Judge tuning |
| C2 | 2 | Recommend bounds from evidence instead of a pair quota | 1 | B | DONE | fictional-winner | - | Judge bound replay |
| C3 | 3 | Separate draw evidence and show one histogram | 1 | C | DONE #2238 | fuzzy-happiness | #2238 | Judge draw histogram |
| C4 | 4 | Sample around the active merge floor | 3 | D | DONE | crispy-fortnight | - | Judge merge floor sampling |
| C5 | 5 | Prefer slices close to the lower sampling center | 4 | E | DONE | animated-spork | - | Judge lower slice weights |
| C6 | 6 | Run the Judge feedback loop without manual inputs | 2, 5 | F | DONE | congenial-guide | - | Unattended Judge feedback |

## 2. Existing local tuning

### Row #1 - Land the local Judge tuning

- **Scope:** Land the existing unmerged config, documentation and tests for the lower target and shorter verdict window.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `config/judges/content-similarity-judge.json`
  - `backend/idhazh/contracts/knobs/content_similarity_judge.py`
  - `backend/tests/contracts/test_content_similarity_judge_config.py`
  - `backend/tests/support/threshold_nights.py`
  - `backend/tests/test_content_similarity_judge_ledger_reads.py`
  - `backend/tests/test_similarity_tenant.py`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - `docs/concepts/growing-reads.md`
- **Acceptance gates:** Local: select the config, ledger-read and tenant window tests. CI: full backend suite, lint and types.
- **Oracle:** The native loader exposes the configured lower target, and the collecting job names the last date in the verdict window but never the date immediately before it. This does not establish whether the new window produces enough evidence.

Table D - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | Set `thresholds.lower_share_level` from 0.05 to 0.25: locate the score where the Judge calls about one in four pairs the same event, not a cosine score of 0.25. | Lower boundary of the undecided range |
| D2 | Keep the seven-date start and cap pair-verdict review at 14 instead of 28 UTC dates. Keep the separate history reads for the fit and score drift. | Recent evidence |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Change the publication floor in the tuning PR | These settings produce Judge evidence, not a publication decision. | Evaluate and adopt a floor separately under B1. | Assembly boundary |

## 3. Read-only bound advice

### Row #2 - Recommend bounds from evidence instead of a pair quota

- **Scope:** Run a chronological replay over named saved inputs that reports the lowest supported upper bound and highest supported lower bound, or a hold, without writing live state.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `backend/idhazh/similarity/threshold_advice.py` (new)
  - `backend/idhazh/content_similarity_judge/replay_threshold_advice.py` (new)
  - `backend/utilities/replay_similarity_threshold_advice.py` (new)
  - `backend/tests/test_similarity_threshold_advice.py` (new)
  - `docs/how-to/evaluate-content-similarity-judge.md`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:** Local: select the focused advice tests. Replay exact saved attempts in date order and report candidates, holds, gaps and confirmation on later digests without supplying event labels. CI: full backend suite, lint and types.
- **Oracle:** Fresh supported verdicts can recommend an edge below the live count gate; the same linked stories, all-YES evidence or the same rolling rows cannot confirm a move. No output is read by Assembly. This does not prove event independence or measure a published merge error rate.

Table F - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| F1 | The replay takes an explicitly named frozen state root, config and list of exact reviewed digest/run/attempt identities in UTC order. Resolve prior verdicts only from the dates the configured window can reach and from attempts available at each decision. Never fill gaps from later repairs or another attempt of the same reviewed date. The upper reference is the run's recorded merge floor, or an explicitly supplied replay reference when replaying old rows; the lower reference is the recorded lower sampling threshold. A replay reference is not an applied floor. Print advice or hold and the evidence dates and counts; do not write ledgers, config or a new persisted format. | Bounded and repeatable read |
| F2 | Use the shortest configured trailing window with score coverage on both sides of the reference even after dropping any one dependency group. Deduplicate to the newest reading before filtering and use comparable, agreeing non-headline verdicts. For the deletion check, group article keys linked by agreeing YES pairs; leave out every comparison touching that group. NO and UNCLEAR do not join groups. The group is a test of dependence, not proof of independent events. If no window has the required score coverage, hold. | Andre: evidence coverage |
| F3 | Reuse the rising fit for the full input and each group omission, using only definitive YES and NO outcomes for advice. Require both outcomes and an observed crossing at each bound's configured target, supported by scores on both sides. Hold when fits disagree on which way to move outside the existing ignore range. On the existing score step anchored to each reference, choose the lowest legal upper edge at or above every supported upper crossing, and the highest legal lower edge at or below every supported lower crossing. Do not jump missing or mixed score slices: newly merged slices need agreeing YES and newly distinct slices need agreeing NO. Unclear answers never establish support. A move widening the undecided range needs evidence against the old assignment. Hold rather than proposing overlapping bands. Report any allowed next step separately, and do not call a capped step safe unless it meets the same evidence checks. | Andre: conservative bounds; existing geometry |
| F4 | Freeze the candidate and affected slices. Count the proposal date once in the configured consecutive-date rule; require genuinely new evidence on later dates. Retries do not add a date. Exclude verdicts sharing a canonical article or an agreeing-YES-linked group with the proposal's evidence. Do not select a new candidate on the confirmation rows. Failed or missing support gives a hold and names the unresolved slice closest to the reference, if identifiable. This automatic check guards against repeated evidence; it does not prove distinct events. Compare time to corroborated advice and later reversals against the live rule on the same saved inputs. | Andre and Fowler: unattended confirmation |

Table G - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Reduce the live gate to a smaller fixed count | A count cannot distinguish contradictory verdicts, a one-sided sample or many reports of the same event. | A separate validation of what moves such a gate would permit and whether those moves are supported. | Evidence quality |
| G2 | Require hand-labelled event groups for nightly advice, or claim that automatic groups prove accuracy | The former needs an operator every night; the latter confuses repeatable Judge answers with truth. | Use independent labels for a separate publication evaluation, not for sampling or nightly advice. | Judge-to-Assembly boundary |

## 4. Saved draw contract and histogram

### Row #3 - Separate draw evidence and show one histogram

- **Scope:** Land native contracts and compatible readers, plus one histogram of actual selected-attempt draws, without changing the picker or writing the new records.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `config/appearance.json`
  - `backend/idhazh/contracts/appearance_config.py`
  - `backend/idhazh/contracts/story_similarity_draw_sampling.py` (new)
  - `backend/idhazh/contracts/story_similarity_diagnostics.py`
  - `backend/idhazh/contracts/story_similarity_judge_feedback.py` (new)
  - `backend/idhazh/contracts/story_similarity_threshold_history_row.py`
  - `backend/idhazh/contracts/__init__.py`
  - `backend/idhazh/contracts/knobs/console_style.py`
  - `backend/idhazh/content_similarity_judge/tenant.py`
  - `backend/idhazh/ledger/persist.py`
  - `backend/idhazh/stages/review_thresholds.py`
  - `backend/tests/contracts/_fixtures.py`
  - `backend/tests/contracts/test_console_style_binding.py`
  - `backend/tests/contracts/test_story_similarity_threshold_history_row.py`
  - `backend/tests/contracts/test_panel_queries.py`
  - `backend/tests/test_similarity_tenant.py`
  - `frontend/scripts/build-frame-css.mjs`
  - `frontend/src/styles/frame.generated.css`
  - `frontend/src/lib/charts/d3/drawSliceDistribution.ts` (new)
  - `frontend/src/lib/charts/d3/scoreIntervals.ts`
  - `frontend/src/lib/console/console-style.ts`
  - `frontend/src/lib/console/judge-draw.ts`
  - `frontend/src/lib/console/judge-observations.ts`
  - `frontend/src/lib/console/queries/judgement.ts`
  - `frontend/src/routes/console/judgement/JudgeCutoffDiagnostics.svelte`
  - `frontend/src/routes/console/judgement/JudgeDrawHistogram.svelte` (new)
  - `frontend/src/routes/console/judgement/JudgeDrawIntervals.svelte`
  - `frontend/src/routes/console/judgement/JudgeObservations.svelte`
  - `frontend/src/routes/console/judgement/JudgeScoreRanges.svelte`
  - `frontend/tests/console-judge-visual-trial.spec.ts`
  - `frontend/tests/console-judgement-nothings.spec.ts`
  - `frontend/tests/support/console-sources.ts`
  - `tests/fixtures/contracts/appearance-config/knobs-set-away-from-the-defaults.json`
  - `tests/fixtures/contracts/story-similarity-draw-sampling/partition-with-an-off-grid-floor.json` (new)
  - `tests/fixtures/contracts/story-similarity-judge-feedback/frozen-upper-proposal.json` (new)
  - `docs/architecture/contracts/schemas.md`
  - `docs/architecture/publishing/autotune-content-similarity.md`
  - `docs/architecture/publishing/console.md`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - `docs/concepts/config/appearance.md`
  - `docs/concepts/console-design/the-mark-shapes-a-panel-may-reach-for.md`
- **Acceptance gates:** Local: select the named contract and tenant checks; from `frontend/`, run `npm run test:changed -- --spec console-judge-visual-trial.spec.ts`. Smoke one selected draw in both themes, an absent draw and one unaffected page in the integrated browser. CI: native and frontend field-set and vocabulary bindings, compact old/new read compatibility, site build and full suites.
- **Oracle:** A wrong-attempt draw declaration is refused; a future-dated hint is refused on write and dropped by itself on a stored read. Sampling bounds stay distinct from learned estimates, and the bars, percentages and guides update from the exact selected attempt. Equal counts in unequal widths produce equal area. This does not prove the new producer emitted evidence or measure Judge accuracy.

Table H - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| H1 | Declare `ContentSimilarityDrawSampling` as one versioned Pydantic document. Fields: UTC `date`, `run_id`, positive `attempt`, `merge_floor` (exact score-only floor in the prepared Assembly settings), `lower_threshold` (unrounded), `lower_anchor` (grid point used), `half_width`, `pair_budget`, and ordered `slices` of `{bucket, low, high}` using `PairBucket`. The grid partitions the signed score range; interior edges go to the right, with the highest score in the last slice. At most `pair_budget + len(PairBucket)` slices: a funded bucket is bounded by its ceiling and an unfunded bucket can retain one interval. The Council receipt supplies the build revision and authenticates `.draw-sampling.json` by size and digest; no receipt authorization changes. | Native contracts; Council transport |
| H2 | Add nullable `draw_sampling` and `merge_floor_support` compact text columns to `threshold-history`. The first stores H1 as-is. The second is a native `MergeFloorSupport` with `width`, nullable `first_date` (first contributing UTC digest), `nights_used`, `usable_below`, and `usable_at_or_above`. Its center and identity come from H1 and its last eligible date from the parent row. Missing support stays null; measured zero is explicit. Require matching H1 for populated support. Every measured positive `slice_outcomes` slice must match a declared interval and bucket and close over the existing draw/return totals. Stamp changed schemas and keep old missing fields nullable through compact reads. | Native shape and compatibility |
| H3 | Keep `upper_threshold_before` and `upper_threshold_after` as the Judge's learned values, with upper agreement metrics at their existing learned reference. On legacy rows saved `*_before` values also identify historical sampling references. Project `draw_sampling` in the existing exact-day and draw-window queries. New readers take sampled bounds from H1 and label learned results separately. The pair fields `*_threshold_in_force` still mean raw thresholds used for sampling. Never substitute current Assembly config for a historical marker. | Saved draw semantics |
| H4 | Declare one nullable, versioned compact `judge_feedback` cell on `threshold-history`. Use the same meaning stamp and temperature as `UpperFitEvidence`; both are required for frozen results. Record one result per bound with reference score, target YES share and optional unresolved `{bucket, low, high}` interval. `hold` names a reason and ordered `evidence_attempts`; `checking` and `recommend` retain a frozen `proposal` with candidate score, affected half-open intervals, ordered `discovery_attempts` ending at `proposal_attempt`, and distinct later `confirmation_attempts`. Each attempt reference is `{date, run_id, attempt}`. `recommend` confirms the frozen candidate; `proposal_attempt` is its source. Require one `evidence_sha256` to bind the bound's reference and target, the reading identity, and the canonical typed replay inputs in order. Include the exact input identities and readings that displaced older pairs, not raw Parquet bytes or persisted article-key lists. A same-attempt rewrite can change the evidence; reconstruct only from those exact inputs and verify the digest. If unavailable, changed or incompatible, retain the record, hold with a reason and use ordinary sampling. Fresh writes reject future digest/run/attempt references; stored readers discard only malformed or future-dated hints and keep verified history. H1's `feedback_source` identifies a prior attempt only when its hint changed allocation. Version and validate before enabling the writer. Assembly reads neither hints nor advice. | Saved evidence, replay and Assembly boundary |
| H5 | Use the selected digest's exact-attempt detail read and measured `slice_outcomes`; no pool, verdict or replay read for the histogram. Use each saved slice's actual width, including coarse slices, and width-adjusted percentage heights so area represents share of all draws. Recalculate band shares from total draws on each selection. Include exact counts in the shared readout and above bars when they fit. Show lower-tail context with its count outside the zoom. Show a reason instead of bars if the saved slice counts are unavailable. | Saved-draw chart |
| H6 | Keep teal for the lower band, muted periwinkle for the coarse middle and pink for the upper band in both themes; use stripes on high-score checks and labels and brackets as well as color. Mark the recorded lower sampling center with a quieter dotted guide. Mark the recorded merge floor with the more prominent dotted `Similarity merge floor` guide. Use declared band extents when present; legacy rows get only saved slice geometry and the historical lower line, not an invented merge floor. Leave learned estimates, reporting cutoffs and replay out of the histogram. | Preview design and historical truth |

Table I - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Put the active floor in the learned upper fields | A past analysis would appear to recommend or use a score it never measured. | Migrate the learned state and its readers; storage of the two facts is needed either way. | Native contract |
| I2 | Make bar heights raw counts over true widths | The wider middle bars would exaggerate their share. | A categorical count chart would give up the continuous score scale and exact merge-floor position. | Histogram geometry |

## 5. Upper sampling and settlement

### Row #4 - Sample around the active merge floor

- **Scope:** Use the applied Assembly floor as the upper sampling center at preparation, verify and file the draw in settlement, and count comparable Judge evidence beside that floor without changing Assembly.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `backend/idhazh/content_similarity_judge/tenant.py`
  - `backend/idhazh/similarity/draw_verification.py` (new)
  - `backend/idhazh/similarity/sample_diagnostics.py`
  - `backend/idhazh/similarity/selection.py`
  - `backend/idhazh/similarity/slices.py`
  - `backend/idhazh/similarity/threshold_evidence.py`
  - `backend/idhazh/stages/file_pair_verdicts.py`
  - `backend/idhazh/stages/pick_item_pairs.py`
  - `backend/idhazh/stages/review_thresholds.py`
  - `backend/tests/test_review_thresholds.py`
  - `backend/tests/test_review_thresholds_stage.py`
  - `backend/tests/test_similarity_handoff.py`
  - `backend/tests/test_similarity_sampling_chance.py`
  - `backend/tests/test_similarity_selection.py`
  - `backend/tests/test_similarity_slices.py`
  - `backend/tests/test_similarity_tenant.py`
  - `backend/tests/test_similarity_threshold_evidence.py`
  - `docs/architecture/contracts/schemas.md`
  - `docs/architecture/publishing/autotune-content-similarity.md`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:** Local: select the slice, selection and picker-to-settlement tests with the shared launcher. CI: full backend suite, lint and types. Observe the first scheduled attempt after merge: compare the recorded floor, realized upper edges and drawn/usable support; surface discrepancies rather than dispatching a writing workflow as a test.
- **Oracle:** The same scored pool and unchanged quota pick different upper slices when only the Assembly floor moves; settlement reproduces the prepared geometry and includes usable evidence on both sides of that floor, even where an old learned upper window would miss it. This does not show which floor should be adopted or guarantee the planned share on a sparse night.

Table J - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| J1 | The picker still uses Assembly's shared cross-outlet pair scoring and canonical-pair deduplication. Read the floor from `settings.app.assemble.same_story.floor_min` on the prepared invocation, not an old digest manifest, learned upper value or reporting cutoff. Keep the learned lower threshold with its existing lookup and start fallback. Do not change publication, scoring, weights, quota allocation or deterministic pair order. | Shared scoring and sampling intent |
| J2 | Keep the lower grid. Build the upper fine grid around the exact floor plus or minus the configured half-width, even if the floor is between old grid points. Use the existing funded-slice and minimum-pairs allocation rules. End the coarse middle at the upper-band start with a shorter slice if needed. Pass one grid to selection and H1. Accept touching bands; refuse reversed or overlapping bands or a tail below the existing minimum width rather than shifting or squeezing them. | Exact centering and slice constraints |
| J3 | A ready invocation from the new picker must have verified H1 in its declared preparation files. Settlement reconciles raw centers and exact slice edges with H1 and the learned lower prior. Partial returns cannot stand in for the draw. Keep legacy verification for legacy input. Limit a lower move inward against the stricter of the learned upper value and the applied floor so the next draw can fit if the floor stays put. Keep the learned upper fit as an observation, not as the sampling center or publication recommendation. | Exact-attempt handoff |
| J4 | Populate H2 via the bounded adaptive selector centered on the recorded floor and `thresholds.near_threshold_width`. Use comparable, agreeing non-headline verdicts, the newest row per pair and only today's exact attempt for today's returns. Report counts strictly below and at-or-above the floor, including zero. These counts describe the available evidence; they do not choose a floor. The current count gate for live learned moves remains separate from row 2. | Judge as fact finder |

Table K - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Round the sampling center up or recenter an old histogram | One shifts the band away from the floor; the other invents a draw. | Require aligned floors or deliberately allow a shifted band. Neither shows exact off-grid sampling. | Exact centering |

## 6. Lower-band sampling weights

### Row #5 - Prefer slices close to the lower sampling center

- **Scope:** Bias only the allocation within the lower band toward its current center, preserving the band geometry and total budget.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `config/judges/content-similarity-judge.json`
  - `backend/idhazh/contracts/knobs/content_similarity_judge.py`
  - `backend/idhazh/similarity/draw_allocation.py`
  - `backend/idhazh/similarity/selection.py`
  - `backend/tests/contracts/test_content_similarity_judge_config.py`
  - `backend/tests/test_similarity_draw_allocation.py`
  - `backend/tests/test_similarity_selection.py`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
- **Acceptance gates:** Local: select the config, allocator and picker checks with the shared launcher. CI: full backend suite, lint and types.
- **Oracle:** On a full pool, moving the lower anchor or changing slice widths recomputes the preference while leaving every bucket's quota unchanged. On a sparse pool, the picker respects each slice's cap and leaves no available slice entirely unsampled in a funded band. This does not establish how many usable verdicts will return.

Table L - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| L1 | Add optional `draw.lower_slice_edge_ratio`, strictly greater than zero and at most one. Missing or null keeps the legacy equal-per-slice allocator. Set the committed ratio to one quarter: compute each slice's relative midpoint distance from the realized lower anchor using that side's span, and multiply its width by a linear weight from one at the center to the ratio at the edge. For six equal slices the weights are proportional to `3:5:7:7:5:3`; absolute score edges are never fixed. | Moving lower band |
| L2 | In the weighted lower band, reserve one draw for each nonempty slice in a funded bucket. Apportion the rest by relative weight with largest remainders and break ties in ascending score order. Limit each slice by availability and the existing per-slice cap; reapportion capped leftovers only among siblings that still have room. Other buckets keep the existing allocator. Bump the Judge config revision and preserve evidence key and score semantics. | Existing budget and sampling contract |

Table M - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Assign fixed counts to named score intervals | A moving center or a change in slice width would allocate draws to the wrong scores. | Fix the lower center and band layout independently of Judge evidence, giving up adaptation. | Moving lower band |

## 7. Unattended Judge feedback

### Row #6 - Run the Judge feedback loop without manual inputs

- **Scope:** Have the ordinary Council settlement write H4 and the next preparation use its gaps to choose what to examine, without a new job or publishing change.
- **Files touched:**
  - `TODO/20261129-judge-merge-floor-handoff-plan.md`
  - `backend/idhazh/content_similarity_judge/draw_feedback.py` (new)
  - `backend/idhazh/content_similarity_judge/exact_attempts.py` (new)
  - `backend/idhazh/content_similarity_judge/feedback_evidence.py` (new)
  - `backend/idhazh/content_similarity_judge/ledger_reads.py`
  - `backend/idhazh/content_similarity_judge/replay_threshold_advice.py`
  - `backend/idhazh/content_similarity_judge/settle_feedback.py` (new)
  - `backend/idhazh/content_similarity_judge/tenant.py`
  - `backend/idhazh/stages/review_thresholds.py`
  - `backend/idhazh/stages/pick_item_pairs.py`
  - `backend/idhazh/similarity/threshold_advice.py`
  - `backend/idhazh/similarity/draw_allocation.py`
  - `backend/idhazh/similarity/selection.py`
  - `backend/tests/test_similarity_tenant.py`
  - `backend/tests/test_similarity_draw_allocation.py`
  - `backend/tests/test_similarity_selection.py`
  - `backend/tests/test_similarity_threshold_advice.py`
  - `backend/tests/test_review_thresholds_stage.py`
  - `docs/architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`
  - `docs/concepts/growing-reads.md`
  - `docs/how-to/evaluate-content-similarity-judge.md`
- **Acceptance gates:** Local: select the named drawer and settlement tests. CI: full backend suite, lint and types. Observe the first scheduled attempt after merge without dispatching a separate workflow.
- **Oracle:** On a bounded two-digest replay, a held bound names its gap and the next preparation uses it automatically without changing bucket totals or consuming extra Judge calls. Repeated replies cannot confirm the same proposal, and a bad hint results in an unchanged baseline draw with a visible reason. This does not decide which floor Assembly adopts.

Table N - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| N1 | Settle on the just-filed attempt and the existing bounded verdict window using Table F. Choose, freeze or check each bound automatically. Keep the two current sampling references. If the floor, target or equivalent scoring or judging settings change, or the proposal falls outside the review window, hold and start a fresh check. Do not mix in legacy estimates or substitute another attempt's returns. Do not change the learned move rules or write Assembly config. | Evidence and adoption separation |
| N2 | Read only the latest settled prior digest visible within the existing picker lookback. Use its compatible gap intervals, not its scores. Map each interval to the overlapping legal slice in the same bucket nearest that reference, breaking ties in score order. Start from the regular draw and lower taper. Move slots from non-target slices furthest from that reference while leaving their existing reserved coverage, keeping the bucket total fixed and capping the receiving slice by availability and the existing per-slice cap. Keep within-slice hash order. If no compatible interval or no slot can move, keep the regular draw and record why. Bind any applied hint to preparation through H1 and do not look back to a different attempt at settlement. | Bounded feedback and budget |

Table O - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | Add more Judge calls for every hold | An empty score range may have no eligible fresh pairs to judge, and extra calls raise the nightly workload. | A separate budget decision and evidence that reallocating existing draws is not enough. | Existing draw budget |
| O2 | Use fitting and score density alone to change what Assembly merges | The same distribution of scores can occur for different events; neither a score gap nor a repeatable Judge verdict establishes publication accuracy. | A separately approved adoption policy and the evaluation in B1. | Assembly boundary |
