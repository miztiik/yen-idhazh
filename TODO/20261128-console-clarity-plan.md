# Make Console windows, counts and workflow evidence easier to read

**Last Updated**: 2026-11-28
**Level**: 3 - shared browser behavior and presentation of existing published evidence; no persisted contract change.

## 0. Operating contract

Table A - Delivery contract

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Let an operator tell what window they asked for, what the data actually covers, and what the records establish without reading the same explanation twice. |
| A2 | Baseline | `main` at `697ca09105d8b63271aee1cf5269d32935976f41`; the Operations loading and daily judge activity merge `abddb9b5af6e` is already an ancestor. Recheck named paths against current `origin/main` at dispatch. |
| A3 | Hard scope - in | - Shared window lifetime, toolbar data line, publication cards, Run health and inspection (outcomes 1, 2, 3, 5, 6).<br>- Pipelines payload cost and failure reasons (4, 7).<br>- Operations Council workflow and Gardener task evidence (8, 9). |
| A4 | Hard scope - out | Table B records the trade-offs. |
| A5 | Chosen strategy | Susan's presentation rulings; keep the existing source windows and queries. Use transient browser or build-view reductions of the same evidence, not new stored fields. For source meaning, the existing input contracts decide. |
| A6 | ESCALATE triggers | 1. A requested reading needs a new persisted field, producer, fetch destination, wider staging or trust-boundary change: pause for Level 5 design; name the missing fact and the bounded input that would provide it.<br>2. Existing evidence cannot support a requested definition, or the work needs a changed route/control, dependency, workflow dispatch or other scope change: [STOP-AND-SURFACE](../docs/how-to/handle-scope-change.md), do not substitute a cohort or label.<br>3. Unresolved design conflict or the cost-overrun trigger in the [execution contract](../docs/how-to/execute-a-plan.md#escalation-when-to-pause-for-the-user). |
| A7 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 1: the proposed PRs share the Pipelines route, Operations docs and the named query tests. Each row is one mergeable PR; its numbered outcomes are separate checks, not independent dispatches. |
| A8 | Common gates | **Local:** from `frontend/`, inspect `npm run test:changed -- --list`, run `npm run check` and the row's named `--spec` selection. Use the [production preview and integrated browser smoke](../docs/how-to/run-the-gates.md#smoke-test-a-published-site-change-by-hand): affected views and one cross-page smoke, no new console errors or unexpected 404s, screenshots for changed layouts, and an isolated empty or absent data check. Record the input, source revision, selection and result. **CI:** require `scope`, `gates` and `site` on each merge candidate. `site` runs selected frontend logic, the real build, size and published-column checks, and the reader smoke; it does not run the named Console browser specs. No live workflow dispatch is a gate. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

Table B - Scope boundaries

| Id | What stays out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Renaming route titles, changing navigation, replacing controls or redesigning the Explorer workbench | Existing controls and destinations keep their current arrangement. | A separate navigation or interaction problem with a concrete operator impact. |
| B2 | Deployed-site runway, cap date, or a multiplier from digest bytes to built site bytes | The operator gets a payload-only estimate, not a basis for deciding when deployment will fail. | Comparable, dated built-tree measurements and a separately reviewed writer/read contract. |
| B3 | Council schedule or run completeness, raw history or workflow links | No report cannot explain whether work was skipped, cancelled, never scheduled or lost before filing. | Independently published schedule and invocation evidence with bounded retention and consent. |
| B4 | Reconstructing expired Gardener packs, counting dry runs as activity, changing producers, staging policy, or public destinations | Retained receipts and reports are partial history, not a census of writes, deletions or successful jobs. | A separate decision requiring those facts and a compatible evidence source that can support them. |

## 1. Status Reckoner

Table C - Proposed PRs

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Share the mounted window and clarify Console readings | - | A | DONE | shiny-enigma | - | - |
| C2 | 2 | Explain Pipelines payload growth and failure reasons | 1 | B | DONE | shiny-enigma | - | - |
| C3 | 3 | Show Council steps and Gardener outcomes by UTC day | 1, 2 | C | DONE | shiny-enigma | - | - |

- Row 2 uses row 1's Pipelines route, cost-value styling and local coverage placement; both edit `frontend/src/routes/console/+page.svelte`, `frontend/src/lib/console/pipelines/SiteCostPerItem.svelte` and the Pipelines owning page.
- Row 3 follows row 1's Operations coverage placement and owning-page edit, and row 2's changes to `frontend/tests/console-panel-queries.spec.ts`. Do not dispatch two writers to that spec or to the same Reckoner line.

## 2. Shared window, layout and inspection

### Row #1 - Share the mounted window and clarify Console readings

- **Scope:** Ship outcomes 1, 2, 3, 5 and 6 on the existing Console routes without changing what is queried or counted.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/+layout.svelte`
  - `frontend/src/routes/console/+page.svelte`
  - `frontend/src/routes/console/data-explorer/+page.svelte`
  - `frontend/src/routes/console/judgement/+page.svelte`
  - `frontend/src/routes/console/judgement/MergedStoriesPanel.svelte`
  - `frontend/src/routes/console/machine/+page.svelte`
  - `frontend/src/routes/console/model/+page.svelte`
  - `frontend/src/routes/console/operations/+page.svelte`
  - `frontend/src/routes/console/voices/+page.svelte`
  - `frontend/src/lib/components/WindowControl.svelte`
  - `frontend/src/lib/components/WindowControlSource.svelte`
  - `frontend/src/lib/components/WindowStatus.svelte`
  - `frontend/src/lib/components/WindowCoverage.svelte`
  - `frontend/src/lib/console/window-slot.ts`
  - `frontend/src/lib/console/window-preference.ts`
  - `frontend/src/lib/console/waiting.ts`
  - `frontend/src/lib/console/explorer/ShapePanel.svelte`
  - `frontend/src/lib/console/voices/FeedsFailedPanel.svelte`
  - `frontend/src/lib/console/pipelines/AtAGlance.svelte`
  - `frontend/src/lib/console/pipelines/SiteCostPerItem.svelte`
  - `frontend/src/lib/console/pipelines/RunHealth.svelte`
  - `frontend/src/routes/console/RunHealthPanel.svelte`
  - `frontend/src/lib/components/ChartReadout.svelte`
  - `frontend/tests/console-window.spec.ts`
  - `frontend/tests/console-waiting.spec.ts`
  - `frontend/tests/console-published.spec.ts`
  - `frontend/tests/console-pipelines-lifecycle.spec.ts`
  - `frontend/tests/console-pipelines-window-page.spec.ts`
  - `frontend/tests/console-pipelines-reserved.spec.ts`
  - `frontend/tests/console-pipelines-retained-window.spec.ts`
  - `frontend/tests/console-machine-journey.spec.ts`
  - `frontend/tests/console-model-builder.spec.ts`
  - `frontend/tests/console-data-explorer-still.spec.ts`
  - `frontend/tests/support/retained-telemetry.ts`
  - `frontend/tests/fixtures/panels/RetainedTelemetry.svelte`
  - `docs/architecture/publishing/what-sits-above-every-console-route.md`
  - `docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md`
  - `docs/architecture/publishing/what-the-pipelines-route-draws.md`
  - `docs/architecture/publishing/what-operations-draws.md`
  - `docs/architecture/publishing/data-explorer-state.md`
  - `docs/concepts/console-design/how-the-data-explorer-shares-the-window.md`
  - `docs/concepts/console-design/the-rules-every-console-chart-obeys.md`
  - `docs/concepts/console-design.md`
  - `docs/concepts/design-system.md`
  - `docs/concepts/ui-shell.md`
  - `docs/concepts/config/appearance.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-window.spec.ts --spec console-waiting.spec.ts --spec console-published.spec.ts --spec console-run-health.spec.ts --spec console-pipelines-lifecycle.spec.ts --spec console-pipelines-window-page.spec.ts --spec console-pipelines-reserved.spec.ts --spec console-pipelines-retained-window.spec.ts --spec console-machine-journey.spec.ts --spec console-model-builder.spec.ts --spec console-data-explorer-still.spec.ts`. Update old storage/toolbar assertions in place. Race tests must deliberately select a narrow window before holding an uncached wider request; do not fake a short initial preset or weaken the late-answer assertion. Retire the price text asserted only by the retained fixture: production `monthsFor` callers return zero; retain the independent window and request-bound checks. Review Pipelines desktop and its narrow stack, the Explorer answer with a changed draft, and the shared line on the other routes. Use one true touch interaction. **CI:** A8, including frontend logic for window, publication counts and Run health. Update the cited owner sections in place rather than adding a second window policy.
- **Oracle:** For each outcome in Table D, compare the live behavior with the declared input and rule, then record the stated limit.

Table D - Decisions and focused outcome checks

| Id | Outcome | Decision and expected edit | Focused oracle and its limit | Authority |
| --- | ---: | --- | --- | --- |
| D1 | 1 | Treat the validated `console.default_window_days` (currently `14D` in the shipped appearance config) as the initial value on every new layout mount. `createWindowPreference` retains validation and in-memory selection but no `mount`, storage key, reads, writes or migration. Keep the route-identity and teardown guard in `window-slot`. Explorer seeds from the mounted choice: valid linked dates take precedence over a linked preset, and an explicit custom span stays local to the editor. Plain opens may restore recent SQL and table hints, not a recent custom span; explicitly opening a saved question or History entry still restores its own span. An explicit preset choice remains shared until the layout unmounts. No changes to theme, Save, History or link formats. | Put an older supported, non-default preset in legacy storage. An ordinary load still opens at the configured default; choose another preset, navigate via a Console link without a document load, then confirm ordinary reload and a new tab reset. Plain Explorer with custom History still defaults; an explicit custom link fills its dates and runs nothing. This proves layout and link precedence, not that any ledger covers those dates. | Susan, existing Explorer address contract |
| D2 | 2 | Put one `Window: N days (UTC)` line (singular at one day) in the existing `+layout` toolbar, tied to the mounted preset and the shared control's accessible description. Include Explorer; keep its wide toolbar in flow, its own controls in the editor and its custom dates out of the toolbar. Move the ordinary-route `Data sources` disclosure, build time and provenance after route content; keep completion warnings visible outside that disclosure and retain the UTC freshness calculation. Narrow `WindowControlSource` to control/provenance and `WindowStatus` to local packed reach from settled readable answers; retire the top date/status handoff and unused month-price branch. Keep `RouteStatus`/`Reserved` loading, unavailable and retry behavior. Place published bounds at At a glance, the Summaries cards and Judgement's merge panel; place packed reach/counts with Pipelines' native readings, Summaries' native family, Voices' first native panel and Hardware's run-count evidence. Keep `WindowCoverage`'s independently clamped and fixed scopes; let an affected panel print its actual span even when no shared source date is present. Operations keeps dates on its UTC axes/readouts and packed provenance in its moved disclosure. Explorer keeps `RunStatus` for progress, refusal and explicitly prospective query cost. Always show a successful repository answer's `readFrom`/`readTo` next to the answer, even when equal to the draft; reuse the Table note and Chart foot and count the note in the foot's reservation. For quiet repository results without returned bounds, name the snapshotted run's requested dates as requested, not coverage. Local-only results say dates do not filter them; mixed results keep that qualification. | Hold a packed answer whose reach lags a newer private published day. Before it resolves the toolbar names only the preset; after it settles the affected views show their distinct UTC bounds, the toolbar stays put, and provenance follows content. Run an Explorer query and edit From/To without running again: its answer dates do not move in either tab. This cannot prove data was recorded on every interior day. | Susan, [shell owner](../docs/architecture/publishing/what-sits-above-every-console-route.md), [window owner](../docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md) |
| D3 | 3 | Replace the outer Pipelines `Panel` around At a glance with an unboxed addressed heading spanning the group. Preserve `at-a-glance` as one configured entry and preserve the window and chart hooks. Use the existing content-fit grid and Console panel tokens for two equally weighted card surfaces. Keep Articles published first, including when both cards cannot fit on one row; each has its own total, plot and standing reading. Keep the reducer and existing published cohorts (`ChartDay.published` is rendered charts); distinguish missing from observed zero, and do not add a narrative comparing the two cards. | On the same published-day input verify the large view shows two sibling cards of equal weight and the narrow view stacks them in source order. Each card's total equals its own recorded bars and day selection reads its own value. This proves existing cohort presentation, not counts of other visual kinds or unpublished work. | Susan, [Pipelines owner](../docs/architecture/publishing/what-the-pipelines-route-draws.md) |
| D4 | 5 | Pair the wrapped bytes-per-article value in `SiteCostPerItem` with `--console-value-size` and `--console-value-leading`; the current value-size alias inherits body leading. Verify the summary-cost value in `TimeCost` retains its existing matched size/leading aliases. Replace the two introductions and inner heading in Run health with one heading and one explanation: planned and failed sum runs, published counts distinct articles readers received, the line is published divided by planned, and each square is one run. Keep both figures, their common date slots and selection, the per-run/accessibility detail and the single readout. | In a populated Pipelines view, compare computed cost leading with its paired token, not with the reported desktop pixel values. Select a day where run totals and distinct publishing differ; the single Run health explanation matches the selected bars, line, squares and standing values. This does not independently check the producer's de-duplication or scoring. | Susan, existing [Run health meaning](../docs/architecture/publishing/what-the-pipelines-route-draws.md#run-health-is-one-panel-the-days-articles-and-every-run-under-them) |
| D5 | 6 | Use `ChartReadout` to give the selected date and standing values clear emphasis; add a short tap hint for inspectable multi-column readings in the coarse, no-hover presentation. Let compact sibling cards share one hint, and do not promise date stepping on a single-column or unavailable plot. Give Run health the hint once. Keep the existing `pointerReadout` and `createHoverReadout` behavior: touch selects without an overlay, mouse and pen can hover, and arrows/Home/End/Escape remain usable. No second interaction controller. | Use a real emulated touch tap on a non-resting date in the mounted Console and verify its guide/date and exact standing reading persist after lift with no overlay. In the representative desktop check, mouse hover and keyboard reach the same reading and Escape returns to rest. This cannot prove behavior of every touch or pen device. | Susan, [shared readout owner](../docs/concepts/console-design/the-rules-every-console-chart-obeys.md) |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Retune the default or move the preset to session storage | The configured default is already right; restoration overrides it. Session storage still survives reloads. | Another state lifetime to document and test, and the reset would still fail. | Susan, window contract |
| E2 | Keep dated sources in a second toolbar line or choose a common endpoint | It either spends another header line or hides real differences in record reach. | Lost first-screen evidence or discarding a newer valid measurement. | Susan, shell owner |
| E3 | Add touch tooltips or a gesture handler to every chart | The standing strip already accepts tap selection and does not cover the marks. | Duplicate state and hit-testing rules, or an overlay that competes with the reading on a phone. | Susan, shared readout owner |

## 3. Pipelines evidence

### Row #2 - Explain Pipelines payload growth and failure reasons

- **Scope:** Ship outcomes 4 and 7 using existing manifest and item-health evidence, without adding a read or a persisted field.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/+page.svelte`
  - `frontend/src/lib/server/payload.ts`
  - `frontend/src/lib/charts/glance.ts`
  - `frontend/src/lib/console/pipelines/site-cost-per-item.ts`
  - `frontend/src/lib/console/pipelines/SiteCostPerItem.svelte`
  - `frontend/src/lib/console/pipelines/FailureMix.svelte`
  - `frontend/src/lib/console/pipelines/failure-mix.ts`
  - `frontend/src/lib/console/failure-rules.ts`
  - `frontend/src/lib/components/FailureList.svelte`
  - `frontend/src/lib/components/FailureRuleRanking.svelte`
  - `frontend/tests/console-site-size.spec.ts`
  - `frontend/tests/console-published.spec.ts`
  - `frontend/tests/console-band.spec.ts`
  - `frontend/tests/glance-and-rank.spec.ts`
  - `frontend/tests/console-run-health.spec.ts`
  - `frontend/tests/console-pipelines-nothings.spec.ts`
  - `frontend/tests/console-failure.spec.ts`
  - `frontend/tests/console-panel-queries.spec.ts`
  - `frontend/tests/chart-types.spec.ts`
  - `frontend/tests/console-pipelines-native.spec.ts`
  - `frontend/tests/console-pipelines-components.spec.ts`
  - `frontend/tests/console-pipelines-days.spec.ts`
  - `frontend/tests/console-pipelines-retained-failure.spec.ts`
  - `docs/architecture/publishing/console-site-size.md`
  - `docs/architecture/publishing/what-the-pipelines-route-draws.md`
  - `docs/architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md`
  - `docs/concepts/config/appearance.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-site-size.spec.ts --spec console-published.spec.ts --spec console-band.spec.ts --spec glance-and-rank.spec.ts --spec console-run-health.spec.ts --spec console-pipelines-nothings.spec.ts --spec console-failure.spec.ts --spec console-panel-queries.spec.ts --spec chart-types.spec.ts --spec console-pipelines-native.spec.ts --spec console-pipelines-components.spec.ts --spec console-pipelines-days.spec.ts --spec console-pipelines-retained-failure.spec.ts`. Use the real reducer and small inputs; retain the existing named-file manifest reader check and rendered absent/decrease cases. Inspect one populated Pipelines view: bytes per article first, estimate below, reasons beside the chart when both fit and after it when they do not. Keep loading and retry independent. **CI:** A8, including frontend logic for both reducers and manifest absence. Replace obsolete year and ranking wording in the owning sections; leave the built-site weight gate and saved band producer unchanged.
- **Oracle:** Table F tests the exact size arithmetic on independent pairs and the conservation of each failure row on its selected stage.

Table F - Decisions and focused outcome checks

| Id | Outcome | Decision and expected edit | Focused oracle and its limit | Authority |
| --- | ---: | --- | --- | --- |
| F1 | 4 | Use the assembly stage's `site_bytes` on the last run in each already-loaded `digest/.../run.json`; it measures `frontend/public/digest/` only. In `loadManifests`, carry valid bytes and their own `completed_at` into transient `RunSummary` view data, with absent bytes null rather than coerced to zero. `glance.ts` and `site-cost-per-item.ts` keep one paired cohort: inside the selected window, a positive published-article count, measured bytes on that digest's manifest and on its immediately preceding held manifest (which may be outside the window). No search beyond the bounded manifest input. Keep signed daily costs, plotted gaps, median/spread and window delta. Choose the most recent valid dated size in the held records by run completion, not digest date, current time or build time. Remove the undated `sizeBytes` override and `years` result. For positive remaining bytes and positive medians, estimate publishing days as `(PAGES_CAP_BYTES - baseline bytes) / (median bytes per article * median articles per publishing day)`; both medians use exactly the paired dates, including signed changes. Keep the existing approximate article equivalent subordinate to the estimate and name the size reference, baseline bytes, recorded UTC date and digest-only scope. If a dated baseline or positive rate is absent, give the reason and no duration; at or above the reference say so, with no negative duration. No deployment countdown. | With a synthetic 1,000-byte reference, paired day rates of 10 and 30 B/article on days with 4 and 2 publications yield a 20 B/article median and 3 articles per publishing day. A latest dated size of 400 bytes leaves 600 bytes, hence 10 estimated publishing days. Include a large unpaired count, a predecessor outside the display, and a backfilled digest whose completion is newest. Verify no duration when date or positive rate is removed, with no tolerance needed for these exact inputs. This cannot estimate deployed bytes, future publishing frequency or a calendar date. | Susan, [manifest and size meaning](../docs/architecture/publishing/console-site-size.md) |
| F2 | 7 | Make the addressed failure panel wide and give its existing chart and `FailureList` a content-fit two-column layout; observe the chart column itself. Keep both record states and the stage picker. `failedRuleQuery` already projects `code` and `failed_rule` with no identities; do not change its declaration or the failure-mix divisor. In `failure-rules.ts`, one failed row in the selected stage/range contributes to exactly one bucket: trimmed nonblank rule, else trimmed nonblank code, else unranked `Reason not recorded`. Keep rule/code keys distinct even when displayed words match; label them `Rule` and `Error code`. Use plain labels for known `FailureCode` values (for example `paywalled` is `Paywall`), retain an unfamiliar nonblank code as a recorded code, and render as text. Use the existing cap and account for hidden ranked rows in the tail. Remove the unused rule-only ranking from `nativeFailureMix` so there is not a second reducer; the stage stack and recorded-zero vs missing behavior stay unchanged. `Failure reasons` remains below the chart in narrow source order. | On small returned rows with both fields, code only, neither, and a nonfailed/out-of-window/other-stage row, reconcile visible plus capped reason counts plus `Reason not recorded` exactly to failed rows at that stage. Include a rule/code label collision and select a second stage; only the reasons change. This proves accounting of returned rows, not root cause, unique articles or the distribution in a production window. | Susan, [Pipelines failure meaning](../docs/architecture/publishing/what-the-pipelines-route-draws.md#what-is-failing-by-stage), existing item-health contract |

Table G - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Convert to calendar years, or treat payload bytes as built site bytes | Neither the daily rate over all calendar days nor the size of the deployed tree is measured here. | A publication-frequency assumption and measured, retained built-tree history; see B2. | Susan, size owner |
| G2 | Rank rules and codes independently or leave code-only rows unknown | The first counts one row twice; the second discards a recorded reason. | Either a new denominator and a different question or losing the explanation the stage already files. | Susan, item-health contract |

## 4. Operations evidence

### Row #3 - Show Council steps and Gardener outcomes by UTC day

- **Scope:** Ship outcomes 8 and 9 on the Operations route that already uses the mounted Console window and bounded packed evidence.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/operations/CouncilRunsPanel.svelte`
  - `frontend/src/routes/console/operations/CouncilJudgeChart.svelte`
  - `frontend/src/lib/console/council-runs.ts`
  - `frontend/src/lib/charts/d3/DateTileGrid.svelte`
  - `frontend/src/lib/console/operations/GardenerActivity.svelte`
  - `frontend/src/lib/console/operations/GardenerTaskReports.svelte`
  - `frontend/src/lib/console/operations/gardener-reports.ts`
  - `frontend/tests/console-panel-queries.spec.ts`
  - `docs/architecture/publishing/what-operations-draws.md`
  - `docs/architecture/publishing/console.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-panel-queries.spec.ts --spec ledger-door.spec.ts`. Amend the existing Council and Gardener reducer cases there; retain the real footer/budget check without changing how packs are found. In integrated preview inspect Operations and cross to Pipelines: step lanes and the separate judge outcomes, Gardener marks and a selected day's reason groups, and the narrow day control. Compare a readable empty Council answer with a missing or refused read while Gardener remains usable; a deliberate missing input is not an unrelated 404. Use already-staged compact examples or ephemeral local packs from the existing test writer, not a live workflow or generated files committed to `state/`. **CI:** A8, including frontend logic for the Operations reducers, the existing real build and reader smoke. Update the Operations owner to describe the two charts without claiming schedule or job completion.
- **Oracle:** Table H uses the same typed facts that drive the grids and their standing readings, with the read state held separate from activity.

Table H - Decisions and focused outcome checks

| Id | Outcome | Decision and expected edit | Focused oracle and its limit | Authority |
| --- | ---: | --- | --- | --- |
| H1 | 8 | Keep Council first (the current config already orders it before Gardener). In `council-runs.ts`, turn the overview from judge rows into three fixed lanes: `Prepare work` (`select_judge_work`), `Judge parts` (`evaluate_work_part`), `Combine results` (`combine_judge_results`). Put each valid step on its own `started_at` UTC day, not the digest date or first step of its attempt. Within a lane/day, a non-no-work report wins over explicit `nothing_to_do`; otherwise show explicit no work, then no report. Use a filled measurement mark, outline and dash with matching text, not a success green. A readable empty answer differs from missing or unreachable: the latter cannot draw a calendar asserting no reports. Preserve partial-evidence notes, loading and retry. Always show separate sections for configured and valid reported judges, directly below, with explicit empty/unavailable states as needed. Keep parts and combine outcomes in their charts and standing readings; retain separate cohorts by judge, digest, run and retry and each cohort's first recorded step day. Do not add attempt selectors or attempt, jump or workflow links. The Council collector's staged `council-run-records` is evidence only for steps that filed. | In the existing Council case, use an older digest, prepare before UTC midnight, a failed part after midnight, an explicit no-work combine and a silent lane/day. Verify each cell's state and inspect a separate judge's parts width and combine result without opening a disclosure. A refused answer must not present the same evidence as a completed empty read. This cannot establish missed, cancelled, unfiled or unscheduled runs. | Susan, [Council producer](../docs/architecture/publishing/llm-council.md#the-venue-keeps-its-own-record-of-every-unit-it-ran) |
| H2 | 9 | In `gardener-reports.ts`, classify non-preview task rows by `work_ended_at` UTC day and the recorded `stopped_because`: Deferred is an amber triangle, Limit reached (`ceiling`) a hollow neutral circle, and Failed a red square only for explicit failures. Render corresponding labels and shapes in `DateTileGrid` and the Gardener key. Remove the tile-cell links/captions joining adjacent marks, not the calendar, write lanes or blue recovery diamonds. The selected-day shared readout gives per-outcome counts and groups by task and recorded fault within each outcome; a ceiling with no fault is still a recorded limit. Derive those facts with the lanes and pass the groups to the existing typed date readout; keep detailed recovery/resume/cleanup. `packed-file-unreadable` belongs to Deferred: a needed pack could not be found or read, not a job failure. Keep the verified-footer write date, receipts, read-limit and incomplete-pack states, and preview-vs-applied distinction. A stop and a verified write or recovery can coexist on one day. | Use adjacent days with the same unreadable-pack deferral, plus a reported limit, explicit failure, dry-run preview and verified write/recovery. Inspect a day and reconcile every displayed stop/group to its non-preview rows; the adjacent deferrals stay separate and never increment failures. Verified write and recovery facts remain available. This cannot recover replaced or expired packs or certify a whole job's outcome. | Susan, [Operations owner](../docs/architecture/publishing/what-operations-draws.md), [Gardener stop contract](../docs/architecture/publishing/idhazh-gardener.md#what-stops-a-shard) |

Table I - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Read an empty Council cell as an expected run that missed its slot | The staged inputs contain step reports, not a schedule or invocation roster. | A separate, validated expected-vs-reported dataset and publication boundary; see B3. | Council producer |
| I2 | Join repeated Gardener deferrals with a line or group them with limits | Adjacent reports do not establish continuous work or a shared reason; the two stops ask for different actions. | New continuous interval evidence, or giving up the per-task distinction on the chart. | Susan, Gardener stop contract |
