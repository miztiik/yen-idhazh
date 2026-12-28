# Bound article selection scores to 0-1

**Last Updated**: 2026-12-28

**Level**: 5 (selection policy and persisted score meaning)

## 0. Operating contract

Table A

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | The score the planner compares must be in 0-1 by construction, so repeat picks cannot swamp the score or the chart. |
| A2 | Hard scope - in | Bound the existing base, repeat and first-use terms as specified in Table D; save the exact score used for each pick; make the two existing score panels distinguish bounded scores from old points. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | 1. Confirm the cap, term budget and selected-ledger compatibility rule before implementation. 2. Stop if a current reader cannot consume both versions as declared, or if a change to admission or the pick loop is needed. 3. Do not write code until this is settled, because D1's cap lets a leading feed gain slots: either cap the penalty (D1-D2), or keep today's picks, make the saved 0-1 score the article's base score over its configured maximum, and use the repeat penalty only to order picks. |
| A5 | Chosen strategy | Fowler proposal: keep the highest-score-first scan; bound its existing additive terms before comparing candidates. Not settled: see A4 item 3. |
| A6 | Execution | Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight because the score and its consumers must cut over together; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. AUTHOR-AND-STOP until the user authorizes. |

Table B

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Minimum score, hard feed quotas or new eligibility signals | The planner can still fill available slots from a narrow pool. A bound limits influence, not the number of repeat picks. | A separate decision to leave a slot empty rather than take an eligible repeat. |
| B2 | Re-ranking work already selected or changing digest lead ranking | Old scores remain comparable only within their own scale. The existing digest base-rank input stays unchanged. | An explicit change to historical or digest ranking with named consumers. |

## 1. Status Reckoner

Table C

| ID | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Bound the score the planner compares | - | A | PENDING | - | - | - |

## 2. Implementation

### Row #1 - Bound the score the planner compares

- **Scope:** Ship the bounded planner score, versioned evidence and compatible Console readout in one PR.
- **Files touched:**
  - `TODO/20261228-bounded-article-selection-scores-plan.md`
  - `config/feed-ingest-plan.json`
  - `packages/common-contracts/src/version.ts`
  - `packages/common-contracts/src/schemas/config.schema.ts`
  - `packages/common-contracts/src/schemas/policy.schema.ts`
  - `packages/common-contracts/src/schemas/screened-article.schema.ts`
  - `packages/common-contracts/src/schemas/selection-score-budget.schema.ts` (new)
  - `packages/common-contracts/src/schemas/selected-article-ratings.schema.ts`
  - `packages/common-contracts/src/schemas/selected-article.schema.ts`
  - `packages/common-contracts/src/schemas/planner-stage.schema.ts`
  - `packages/common-contracts/src/schemas/envelope.schema.ts`
  - `packages/common-contracts/src/index.ts`
  - `packages/common-contracts/test/config.test.ts`
  - `packages/common-contracts/test/selected-article.test.ts`
  - `packages/ledger-file-writer/src/read-planner-file.ts`
  - `packages/ledger-file-writer/src/registration.ts`
  - `packages/ledger-file-writer/src/persist-raw.ts`
  - `packages/ledger-file-writer/test/planner-maintenance.test.ts`
  - `packages/ledger-file-writer/test/planner-publication.test.ts`
  - `services/feed-ingest-plan/src/curate-article-portfolio/editorial-selection.ts`
  - `services/feed-ingest-plan/src/curate-article-portfolio/select-diverse-articles.ts`
  - `services/feed-ingest-plan/src/reporting/selected-evidence-markdown.ts`
  - `services/feed-ingest-plan/test/curate.test.ts`
  - `services/feed-ingest-plan/test/diverse-selection.test.ts`
  - `services/feed-ingest-plan/test/policy.test.ts`
  - `services/feed-ingest-plan/test/build-digest-selected-artifact.test.ts`
  - `tests/fixtures/feed-ingest-plan/diverse-selection-cases.json` (existing oracle data)
  - `frontend/src/lib/console/voices/why-chosen.ts`
  - `frontend/src/lib/console/voices/WhyChosenPanel.svelte`
  - `frontend/src/lib/console/voices/curation/SelectionCurationPanels.svelte`
  - `frontend/tests/console-voices.spec.ts`
  - `frontend/tests/console-voices-journey.spec.ts`
  - `docs/architecture/contracts/schemas.md`
  - `docs/architecture/sources/feed-curation.md`
  - `docs/architecture/sources/feed-ingest-policies.md`
  - `docs/reference/feed-planner-ledgers.md`
  - `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`
- **Contract and tasks, in order:**

Table D

| ID | Task and decision | Authority |
| --- | --- | --- |
| D1 | **Cap the existing squared terms.** Add positive integer `curate_articles.diversity.repeat_saturation_count`, proposed default 5, shared by feed and website. Each deduction is its existing coefficient times the square of its prior count capped at that setting. Each maximum is the same calculation at the cap. This leaves the curve unchanged through the cap and flat thereafter. Keep the configured first-use bonus. **Known cost:** once competing feeds reach the cap they compare on base score alone, so balancing between them stops. Replaying run `2026-12-26-52026619368`, the leading feed could take up to 65 of 100 slots against 39 recorded (upper estimate, because unpicked articles' scores are not saved); caps of 10, 15 and 20 also exceeded 39. | Fowler; configuration and scoring rule need Level 5 confirmation |
| D2 | **Define the score budget once.** `ratings.score_budget` is a strict object with finite nonnegative `base_offset` (headline deduction ceiling), `base_ceiling` (maximum configured authority plus recency plus length and density), `website_repeat_cap`, `feed_repeat_cap` and `first_use_cap` (configured bonus). In this order add: raw base plus offset, unused website deduction, unused feed deduction, and earned bonus. Divide by the sum of their respective maxima, added in the same order; require a finite positive denominator. Reject invalid budgets and out-of-budget components rather than clipping the final score. Use the same calculation in the selector, schema validation and breakdown; keep the saved raw base and signed evidence for digest rank and exact readback. | Fowler |
| D3 | **Prepare readers before switching writers.** Date-stamp the changed config, selected batch (including partitioned), selected row, planner artifact and digest artifact; add changelog entries and retain the known digest artifact readers with their original meaning. Current ranked batches and new raw selected rows require a budget; unranked explicit-page digest input stays unranked. For selected metadata only, validate the preceding selected-row stamp with its original row schema when used for packing, publication and the recent-selection URL hold. Preserve the original points on repack and write null budget for those rows. On archive read, null or absent means legacy points; only the two known row stamps may pack together. Other planner ledgers and current planner replay retain their existing refusal rules. | Fowler; selected-ledger exception needs Level 5 confirmation |
| D4 | **Compare and record the bounded number.** Keep the scan, feed and website keys, duplicate handling, exact-score tie-break and fill-until-cap-or-exhaustion behavior. Persist the exact score compared and the signed terms that reproduce it. Feed authority, reliability, freshness and article-substance measurements are unchanged; only the bounded selection comparison changes. | Fowler |
| D5 | **Read the new scale, not the old extremes.** Show bounded scores on a labeled 0-1 axis in the existing score distribution panel. Show the same contributing fractions in the score-breakdown readout with no second frontend scoring rule. Label legacy point scores in details and keep them out of all bounded aggregates and axes. Do not infer the scale from the value, since old point scores can also fall between zero and one. Leave publisher and feed charts alone. | Fowler; published surface review before merge |

- **Acceptance gates:** Local: inspect `test:changed -- --list`, run the native checks and focused selector, contract and Parquet tests listed above, then run the changed Console logic specs. CI: full merge-candidate checks, digest handoff and representative Voices browser journey. Use the integrated browser for the changed view, a cross-page smoke and the no-data state per `CLAUDE.md` section 11. Do not dispatch a production run as a gate.
- **Oracle:** Drive the real selector and Parquet reader with repeated-feed candidates and comparable candidates from other feeds. Assert that the same exact finite score the selector compared survives readback in 0-1, each deduction grows to its configured cap and no further, and exact ties, unique picks and normal capacity accounting still work. Exercise both score endpoints, absence of fresh candidates, and a mixed old/new file where an old negative outlier is inspectable without entering the new chart. This proves the bounds and readout, not how much source concentration will change in production.
- **Rejected alternatives:**

Table E

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Rescale the old final points or clip the chart | Leaves the large penalty in control of picks; chart clipping only hides it. | Same selections with less transparent explanation. | Fowler |
| E2 | Replace the selection algorithm | Bounding the existing terms does not require a different search, diversity model or external dependency. | New ranking behavior and a separate editorial comparison before rollout. | Fowler |
