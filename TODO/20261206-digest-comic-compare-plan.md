# Compare illustrations for selected digest stories

**Last Updated**: 2026-12-06

**Level**: 5 - Supervised model processes and versioned workflow handoffs.

## 0 - Operating contract

**Table A - Scope**

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Compare images from the same prompt before deciding which digest stories benefit from an illustration or a policy cartoon. |
| A2 | Hard scope - in | - A flexible batch from one committed UTC `digest.json`.<br>- A1 FLUX.2 klein 4B and A3 Animagine XL 4.0 on separate hosted workers, with an identical prompt and seed per item.<br>- Editable prompt profiles under `config/article-illustrator/` and one downloadable offline HTML report produced in TypeScript. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | Stop before adding a different inference destination, changing either model, raising runner limits, or publishing to the digest. A failed worker is visible in a partial report; do not silently serialize or substitute a model. |
| A5 | Chosen strategy | Fowler: freeze the batch once and isolate the two workers. Susan: make the paired art visible first and the exact evidence expandable. The hosted run publishes a workflow artifact, not a digest change. |
| A6 | Execution | Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. |

**Table B - Boundaries**

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Publishing pictures to the digest | The report supports editorial selection but adds nothing to the reading page. | Separate publishing decision for approved images only: an optional asset pointer, a disclosure and alt text, retention and site-size checks. |
| B2 | Private editorial briefs in the hosted run | The hosted comparison uses configured neutral profiles; editor-written satire can be compared locally. | A private artifact destination and a reviewed brief handoff. The hosted HTML and short-lived worker files are downloadable by repo readers. |
| B3 | An automated model judge or image ranking | The operator checks fidelity and usefulness; five examples are not a benchmark. | A representative reviewed sample establishing that scoring would change editorial decisions. |

## 1 - Status Reckoner

**Table C - Delivery order**

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Freeze selected inputs and validated prompt profiles | - | A | IN-FLIGHT | comic-image-models | - | - |
| 2 | Run the two independent model jobs | 1 | B | IN-FLIGHT | comic-image-models | - | - |
| 3 | Collect the jobs into one offline review | 1 | B | IN-FLIGHT | comic-image-models | - | - |
| 4 | Dispatch the hosted comparison | 2, 3 | C | PENDING | - | - | - |

## 2 - Input

### Row #1 - Freeze selected inputs and validated prompt profiles

- **Scope:** Freeze the edition, selected summaries, prompt profile and exact per-story input once.
- **Files touched:** `config/article-illustrator/settings.json`, `config/article-illustrator/prompts/line-art.txt`, `config/article-illustrator/prompts/stick-figure.txt`, `config/article-illustrator/prompts/policy-cartoon.txt`, `tools/article-illustrator/bun.lock`, `tools/article-illustrator/package.json`, `tools/article-illustrator/tsconfig.json`, `tools/article-illustrator/declare-batch.ts`, `tools/article-illustrator/load-settings.ts`, `tools/article-illustrator/prepare-batch.ts`, `tools/article-illustrator/test/prepare-batch.test.ts`.
- **Acceptance gates:** GitHub CI TypeScript suite. No local model run is required.
- **Oracle:** The selected IDs, capped excerpts and final text are fixed and reproduced in both request bodies; this cannot establish image quality.

**Table D - Decisions and alternatives**

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | Read the committed edition written by `assemble`, then try yesterday UTC only when selection is implicit. Accept named IDs or a bounded sample. Use up to 300 words without padding. The first trial explicitly selects five summaries long enough to provide 300 words; shorter items remain available for other batches. | Fowler |
| D2 | Load and validate the named templates from the settings directory. Keep a short shared image prompt so comparison is not driven by different model truncation. Record the excerpt, actual prompt, template hash and seed. | Fowler |

**Table E - Rejected alternatives**

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Require 300 words for every run | Most digest summaries are shorter. | Only 18 of 854 summaries in the checked 5Dec and 6Dec editions could supply 300 words; selecting from that set would exclude the rest. | Input observed |

## 3 - Generation

### Row #2 - Run the two independent model jobs

- **Scope:** Start one CPU job per model with a per-worker capacity check and retain independently verified results.
- **Files touched:** `.github/workflows/article-illustrator.yml`, `tools/article-illustrator/stage-worker-assets.ts`, `tools/article-illustrator/verify-assets.ts`, `tools/article-illustrator/call-image-runtime.ts`, `tools/article-illustrator/compare-batch.ts`, `tools/article-illustrator/validate-image.ts`.
- **Acceptance gates:** GitHub CI type and native protocol checks, then the dispatch in row 4.
- **Oracle:** Two model jobs receive the same frozen batch; each loads only its own pinned components, and each result joins its planned slot. A job overlap does not prove overlap during sampling.

**Table F - Decisions**

| ID | Decision | Authority |
| --- | --- | --- |
| F1 | Workers use authenticated loopback inference, one active image per model, no prompt text in process arguments, and no upload to the digest. Each worker measures its own memory rather than adding both models' weights together. | Fowler |
| F2 | Each job uses the same canvas and seeds and its model's configured sampling. Keep job clocks and settings visible; do not interpret shared seeds as equal noise or pretend separate clocks prove sampling overlap. | Fowler |

**Table G - Rejected alternatives**

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Qualify the hosted pair on a single desktop | Shared free memory does not measure two hosted workers. | Bringing up both locally needs space for both model loads and would still not qualify hosted wall time. | Fowler |

## 4 - Review

### Row #3 - Collect the jobs into one offline review

- **Scope:** Validate the versioned handoffs and embed matched PNGs in one report without an external resource request.
- **Files touched:** `tools/article-illustrator/declare-workflow.ts`, `tools/article-illustrator/run-workflow.ts`, `tools/article-illustrator/run.ts`, `tools/article-illustrator/render-report.ts`, `tools/article-illustrator/report.css`, `tools/article-illustrator/test/render-report.test.ts`.
- **Acceptance gates:** GitHub CI verifies report safety, matched inputs, and persisted handoff validation.
- **Oracle:** The rendered file accounts for both planned images per item and retains verified peers when one result is missing; it cannot decide whether the picture adds value.

**Table H - Decisions**

| ID | Decision | Authority |
| --- | --- | --- |
| H1 | Let the two outputs lead, with A1 before A3. Keep exact input and settings in native disclosures, stack windows on phones, and present held, failed and missing images without placeholder art. | Susan |
| H2 | Include UTC time, run ID, attempt, job and task in the filename. Use versioned batch and worker envelopes keyed by run attempt, commit, model and prompt. Reject another attempt rather than combining inputs. | Fowler |

**Table I - Rejected alternatives**

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Link to images from the report | The copied file would not work offline. | Separate image access, URLs and retention. | Susan |

## 5 - Hosted qualification

### Row #4 - Dispatch the hosted comparison

- **Scope:** Gate the PR in GitHub CI, then trigger the registered workflow once for the five-story trial.
- **Files touched:** `.github/workflows/ci.yml`, `frontend/scripts/test-scope.ts`, `frontend/scripts/tests/test-scope.test.mjs`, `docs/how-to/compare-digest-illustrations.md`, `docs/how-to/run-the-gates.md`, `docs/reference/github-actions.md`, `docs/reference/repository-layout.md`.
- **Acceptance gates:** GitHub CI before merge. After the workflow is on main, dispatch the real pilot for the named 6Dec UTC edition and record the run and artifact state.
- **Oracle:** The hosted run schedules both models, and a complete report accounts for ten verified images (five stories times two models). A launch or partial artifact is not evidence of successful inference.

**Table J - Decisions**

| ID | Decision | Authority |
| --- | --- | --- |
| J1 | Run native validation in CI and qualify actual model execution in the manual workflow; no production digest writer is involved. | Fowler |

**Table K - Rejected alternatives**

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Trigger it from every code or digest change | Regular CI does not need to download and load the models. | Two long jobs and repeated draft artifacts without an operator selecting the trial. | Fowler |
