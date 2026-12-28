# Stop one feed filling a run, and show scores from 0 to 1

**Last Updated**: 2026-12-28

**Level**: 3 (which articles a run picks, and the Console score panels; no saved row format changes)

## 0. Operating contract

Table A

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | A run keeps picking until it has 100 articles. Once other feeds run out, one or two large feeds fill the rest, and their scores fall far below zero. |
| A2 | Hard scope - in | Stop picking when the best remaining score is below a configured minimum; show each score as a share of the highest score possible. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | 1. Confirm the stop rule and its default of 0 before writing code: a run can then publish fewer than 100 articles. 2. Stop if a saved row format would have to change. |
| A5 | Chosen strategy | Keep the highest-score-first pick loop; add one stop condition, and divide the score for display. |
| A6 | Execution | Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight because row 2 uses row 1's maximum score; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. AUTHOR-AND-STOP until the user authorizes. |

Table B

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Changing the repeat penalty | Nothing today: the stop rule ends a run before the penalty grows large. | A need for more than about seven picks from one feed in one run. |
| B2 | Narrowing or retiring large feeds such as Deccan Chronicle | Their items still compete for every run's slots, up to the stop rule. | A separate editorial decision about that feed. |
| B3 | Fewer daily runs or a smaller article limit | Late runs still ask for 100 and publish fewer. | Late runs publishing too little to be worth running. |
| B4 | Rewriting saved scores | Rows saved before row 1 can stay below zero. | A need to chart older days on the 0-1 scale. |

## 1. Status Reckoner

Table C

| ID | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Stop a run at the minimum score | - | A | PENDING | - | - | - |
| C2 | 2 | Show selection scores from 0 to 1 | 1 | B | PENDING | - | - | - |

## 2. Implementation

### Row #1 - Stop a run at the minimum score

- **Scope:** The pick loop stops when the best remaining score is below the minimum, and records why each remaining article was left out.
- **Files touched:**
  - `TODO/20261228-bounded-article-selection-scores-plan.md`
  - `config/feed-ingest-plan.json`
  - `packages/common-contracts/src/measure-maximum-selection-score.ts` (new)
  - `packages/common-contracts/src/index.ts`
  - `packages/common-contracts/src/version.ts`
  - `packages/common-contracts/src/schemas/config.schema.ts`
  - `packages/common-contracts/src/schemas/rejection.schema.ts`
  - `packages/common-contracts/test/config.test.ts`
  - `services/feed-ingest-plan/src/config/resolve-policy.ts`
  - `services/feed-ingest-plan/src/curate-article-portfolio/editorial-selection.ts`
  - `services/feed-ingest-plan/src/curate-article-portfolio/select-diverse-articles.ts`
  - `services/feed-ingest-plan/src/reporting/selected-evidence-markdown.ts`
  - `services/feed-ingest-plan/src/reporting/selection-exclusions-markdown.ts`
  - `services/feed-ingest-plan/scripts/feed-ingest-plan-policy-report.ts`
  - `services/feed-ingest-plan/test/curate.test.ts`
  - `services/feed-ingest-plan/test/diverse-selection.test.ts`
  - `tests/fixtures/feed-ingest-plan/diverse-selection-cases.json`
  - `docs/architecture/sources/feed-curation.md`
  - `docs/architecture/sources/feed-ingest-policies.md`
  - `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`
  - `docs/reference/feed-planner-ledgers.md`

Table D

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | The cause is supply, not a data fault. Saved picks for 25-28 Dec repeat only 1 address in 2,703, and every Deccan Chronicle, Hindustan Times and Economic Times pick has a publication time. The planner runs 8 times a day and takes up to 100 articles each time, so other feeds run out while whole-site feeds (Deccan Chronicle offers about 400 items a fetch) keep filling slots. | Saved planner rows |
| D2 | Add `curate_articles.minimum_score`, a share of the maximum possible score, default 0 and at most 1. Stop at the first best score below it. Scores never rise within a run because repeat penalties only grow, so this removes exactly the picks below the minimum. A very low value restores filling to the limit. | Fowler; needs confirmation |
| D3 | One shared function computes the maximum possible score from config: source authority weight (a feed weight is at most 1) + recency weight + full length points + name and number density weight + first-use bonus. | Fowler |
| D4 | When a run stops, each remaining unique article gets `REJECTED_BELOW_MINIMUM_SCORE`; a run that fills its limit keeps `REJECTED_GLOBAL_CAPACITY_REACHED`. Saved reason codes and counts are free text, so no saved row changes. Date-stamp the config and the private candidate rejection record. | Fowler |
| D5 | Measured on saved runs, exact for each run: at 0, 26 Dec keeps 745 of 903 picks and 27 Dec 688 of 800, and the most one feed takes in one run falls from 39 and 59 to 7. 28 Dec is unchanged. Day totals can differ because a left-out article returns to later runs. | Saved planner rows |

- **Acceptance gates:** Local: `bun run check` and `bun test` in `packages/common-contracts` and `services/feed-ingest-plan`. CI: full merge-candidate checks.
- **Oracle:** Run the real pick loop on a one-feed pool of equal articles with the default minimum: it picks while the score is 0 or higher and records every other article as below minimum. A mixed-feed pool that stays above 0 picks exactly what it picked before. It cannot settle whether readers want shorter late runs.
- **Rejected alternatives:**

Table E

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Cap the repeat penalty | Balancing stops past the cap: replaying 26 Dec, one feed could take up to 65 of 100 slots against 39 (upper estimate). | A replay showing no gain in concentration. | Fowler |
| E2 | A fixed limit per feed | It ignores article quality, and the stop rule already holds one feed to about 7 picks a run. | A limit setting and a rule for empty slots. | Fowler |
| E3 | Save scores in 0-1 units | It changes saved score fields and the digest lead ranking built on them. | Migrating saved planner rows and checking digest order. | Fowler |

### Row #2 - Show selection scores from 0 to 1

- **Scope:** The Console score panels show each saved score divided by the maximum possible score.
- **Files touched:**
  - `TODO/20261228-bounded-article-selection-scores-plan.md`
  - `frontend/src/routes/console/voices/ranking/+page.server.ts`
  - `frontend/src/routes/console/voices/ranking/+page.svelte`
  - `frontend/src/lib/console/voices/why-chosen.ts`
  - `frontend/src/lib/console/voices/WhyChosenPanel.svelte`
  - `frontend/src/lib/console/voices/curation/SelectionCurationPanels.svelte`
  - `frontend/tests/console-voices.spec.ts`
  - `frontend/tests/console-voices-journey.spec.ts`
  - `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`

Table F

| ID | Decision | Authority |
| --- | --- | --- |
| F1 | Shown score = saved points / the shared maximum. Dividing by a positive number keeps the order, so no pick changes; score parts divide by the same number and still add up. | Fowler |
| F2 | The axis runs 0 to 1. Rows saved before row 1 that fall below 0 are counted in the existing "Below zero" reading and left out of both panels' marks. | Fowler; design review before merge |
| F3 | The page reads config at build time and calls the shared function; the frontend keeps no second formula. | Fowler |

- **Acceptance gates:** Local: `npm run test:changed -- --group logic` from `frontend/`, then the browser check in `CLAUDE.md` section 11 on the ranking page, one other page and the no-data state. CI: full merge-candidate checks and the Voices browser journey.
- **Oracle:** A recorded window holding a -200 row and current rows draws a 0-1 axis, counts the -200 row without drawing it, and shows each current score as saved points / the shared maximum. It cannot settle whether today's maximum matches the config an older row was scored under.
- **Rejected alternatives:**

Table G

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Keep raw points and let the axis stretch | One outlier still compresses every other score. | Nothing; it is today's chart. | Fowler |
