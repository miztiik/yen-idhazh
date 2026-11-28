# Make Console loading and chart evidence easier to read

**Last Updated**: 2026-11-28
**Level**: 3 - shared browser behavior and presentation of existing published evidence; no persisted contract change.

## 0. Operating contract

Table A - Delivery contract

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Let an operator see what is still arriving, what a chart counted, and which readings can be compared without guessing. |
| A2 | Baseline | `origin/main` at `1840bbf7dbb96bba87e5694d6595bb65811e867e` contains the original window/layout, Pipelines and Operations deliveries (`1d18d7c9cb9f`, `6758a556c7c3`, `9b1a79ce4d1f`) and removed their completed plan. Outcomes 1-9 below retain those rulings as named checks, not work to redo. Recheck the named inputs against current main before dispatch. |
| A3 | Hard scope - in | - Shared UTC window and readout guarantees, one initial loading pattern with explicit Console-wide adoption.<br>- Pipelines drawing-flow shares and chart-type history; preserve existing publication, cost and failure readings.<br>- LLM Console heading and reported outcomes; preserve judge and Gardener evidence.<br>- Always-visible Hardware phase comparison, per-article ranges and prompt-capacity charts. |
| A4 | Hard scope - out | Table B records the trade-offs. |
| A5 | Chosen strategy | Susan's sufficiency ruling: spend the first screen on the strongest readable evidence, label its limits where it is drawn, and make each exact reading reachable without hover. Keep the existing bounded inputs and native browser renderers. Only transient view values change. |
| A6 | ESCALATE triggers | 1. A verified workflow conclusion, joined visual cohort, hardware measurement or other requested fact needs a new persisted field, producer, fetch destination, data permission or wider staging: pause for Level 5 design. Name the missing fact and the bounded evidence that would supply it.<br>2. If the bounded inputs cannot support a stated comparison, or a route/control, dependency, chart rule or read limit would have to change beyond this plan, [STOP-AND-SURFACE](../docs/how-to/handle-scope-change.md). Price that change; do not silently substitute a cohort, a zero or an inferred success.<br>3. Unresolved design conflict or the cost-overrun trigger in the [execution contract](../docs/how-to/execute-a-plan.md#escalation-when-to-pause-for-the-user). |
| A7 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 1: the rows share this plan's Reckoner, and successive changes reuse the loading, dated-chart and test surfaces. Each row is a mergeable PR; a retained outcome is not a separate dispatch. |
| A8 | Common gates | **Local:** from `frontend/`, inspect `npm run test:changed -- --list`, run `npm run check` and the row's named `--spec` selection with the shared launcher. Record input, revision and result. Use the [production preview and integrated browser smoke](../docs/how-to/run-the-gates.md#smoke-test-a-published-site-change-by-hand): changed surface and one cross-page smoke, no new console errors or unexpected 404s, screenshot changed layout, and confirm missing or empty data does not blank the page. Judge one representative view and only the narrow, theme or data state the change can affect. **CI:** require `scope`, `gates` and `site` on the merge candidate. `site` checks selected frontend logic, the real build, the size limit, published columns and the reader smoke; it does not run the named Console browser specs. No live workflow dispatch or new browser matrix. Update the cited owning docs with each row. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

Table B - Scope boundaries

| Id | What stays out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Changing navigation, unrelated titles, URLs or controls, or redesigning the Explorer workbench | Existing destinations, controls and saved questions keep their arrangement. | A separate operator problem with a change to the affected path or control. |
| B2 | Deployed-site runway, cap date or a multiplier from digest bytes to built site bytes | The operator gets a digest payload estimate, not the date when deployment would fail. | Comparable, dated built-tree measurements and a reviewed writer/read contract. |
| B3 | A workflow schedule or invocation census, a live workflow lookup, raw history or workflow links | No report cannot explain whether work was skipped, cancelled, never scheduled or lost before filing. No tile certifies overall workflow success. | A bounded, consented source of schedule, invocation and terminal outcome evidence, with a separate publication design. |
| B4 | Reconstructing expired Gardener packs, counting previews as applied work, changing producers or publishing private rows | Retained receipts and reports are partial history, not a census of writes, deletions or successful jobs. | A decision that needs those facts and a compatible evidence source that can support it. |
| B5 | New visual history, a proposal-to-publication conversion rate or a new hardware instrument | Counts can be compared on covered dates, not followed item by item; capacity and memory charts describe only the measured inputs. | Bounded per-item lineage for a conversion measure, or a named new hardware measurement, with its producer, retention and trust boundary reviewed. |

## 1. Status Reckoner

Table C - Proposed PRs

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Publish shared chart loading and fix Operations first paint | - | A | DONE | urban-train | - | - |
| C2 | 2 | Finish loading adoption in the workbench and trial charts | 1 | B | DONE | urban-train | - | - |
| C3 | 3 | Draw visual-flow shares and dated chart-type counts | 1 | C | DONE | urban-train | - | - |
| C4 | 4 | Name LLM Console and distinguish reported outcomes | 1 | D | DONE | urban-train | - | - |
| C5 | 5 | Make Hardware comparisons visible and readable | 1, 3 | E | DONE | urban-train | - | - |

- Dispatch in table order when ready. Row 2 uses row 1's shared status and frame. Row 3 uses its pending/ready behavior for browser-drawn plots without changing private data provenance. Row 4 updates the Council panel and state tests changed in row 1. Row 5 reuses the loading and dated bar/readout surfaces from rows 1 and 3. Every row updates only its own Reckoner line.

## 2. Shared chart loading and Operations first paint

### Row #1 - Publish shared chart loading and fix Operations first paint

- **Scope:** Ship one loading pattern on the standard Console routes and fix the premature exit from the Gardener loading frame, without changing the mounted window or data reads.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/lib/components/RouteStatus.svelte`
  - `frontend/src/lib/components/Reserved.svelte`
  - `frontend/src/lib/console/waiting.ts`
  - `frontend/src/lib/console/queries/window.ts`
  - `frontend/src/routes/console/operations/+page.svelte`
  - `frontend/src/routes/console/operations/CouncilRunsPanel.svelte`
  - `frontend/src/routes/console/operations/CouncilJudgeChart.svelte`
  - `frontend/src/lib/console/operations/operation-reads.svelte.ts`
  - `frontend/src/lib/console/operations/GardenerActivity.svelte`
  - `frontend/src/lib/console/operations/GardenerTaskReports.svelte`
  - `frontend/src/lib/console/operations/gardener-activity.ts`
  - `frontend/tests/console-waiting.spec.ts`
  - `frontend/tests/console-panel-queries.spec.ts`
  - `frontend/tests/console-operations-loading.spec.ts` (new)
  - `frontend/tests/console-pipelines-window-page.spec.ts`
  - `frontend/tests/support/ledger-lifecycle.ts`
  - `frontend/scripts/test-groups.ts`
  - `frontend/scripts/tests/test-scope.test.mjs`
  - `docs/concepts/console-design/how-a-console-chart-gets-its-data.md`
  - `docs/architecture/publishing/what-operations-draws.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-waiting.spec.ts --spec console-panel-queries.spec.ts --spec console-operations-loading.spec.ts --spec console-pipelines-lifecycle.spec.ts --spec console-pipelines-window-page.spec.ts`. Register one Operations journey in the Console group. Use staged canary packs or the existing writer with ephemeral rows. Hold the pack plan on an independent index while Council fails and retries. Then release that index and hold named task and footer data: an empty yearly check must be able to finish before the held checks. Release footer reads before the task transfer, then leave and return via a Console link with the same window and retained answers. Observe painted frames and reduced motion while the read is held. Do not expect a second SQL read to finish while a ranged footer request occupies the same worker. **CI:** A8, including status and read-session logic; run the new Console browser case locally.
- **Oracle:** For each rendered first-load stage and warm return, reconcile the named pending parts, visible loading frames and drawn/checked evidence to the exact held or released inputs. The test establishes real panel readiness and reuse, not network throughput or completion of the underlying workflows.

Table D - Decisions and focused outcome checks

| Id | Outcome | Decision | Focused check | Authority |
| --- | ---: | --- | --- | --- |
| D1 | 1 | **Retain mounted window lifetime.** A new layout mounts on validated `console.default_window_days`, with no stored preset; a client route change carries the live choice. Keep route identity and teardown guards. Explorer uses valid linked dates before a linked preset, keeps explicit custom spans local, and restores a saved span only on explicit Save/History selection. A plain open can restore SQL and table hints, not a prior custom span. | Legacy storage cannot win on reload or in a new tab; a non-default choice carries across a client route link. A custom Explorer link fills its dates and runs nothing. | [Window owner](../docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md) |
| D2 | 2 | **Retain one `Window: N days (UTC)` line**, including Explorer and singular wording; it describes the mounted preset, never a data endpoint. Ordinary routes keep `Data sources and build time` after panels, with completion warnings outside and UTC freshness unchanged. Keep actual published, packed, independently clamped and fixed-run reach beside the evidence that uses it. Explorer keeps its controls and status in the workbench and displays the successful answer's own read bounds in Table and Chart; quiet uses requested dates, and local or mixed results qualify date filtering. | Hold packed data behind a newer published date; the toolbar wording and height stay put before and after the answer. Change Explorer's draft dates after a read; neither tab's answer dates move. No bound claims that every interior day was recorded. | [Shell owner](../docs/architecture/publishing/what-sits-above-every-console-route.md), [window owner](../docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md) |
| D3 | 6 | **Retain exact touch and keyboard inspection.** Keep the emphasized date and standing values in `ChartReadout`, one tap hint per compact group and no date-stepping hint on single-column or unavailable plots. Reuse shared readout actions: a tap selects without a tooltip, pointer hover adds a preview, keyboard can reach the same reading and Escape returns to rest. | Use a real touch tap away from the resting date; after lift the date, guide and exact reading persist without an overlay. Mouse and keyboard reach the same standing value. | [Shared chart rules](../docs/concepts/console-design/the-rules-every-console-chart-obeys.md) |
| D4 | 10 | **Ship shared loading and progressive Operations evidence.** The current Operations page mounts no status or frame until the layout's UTC clock sets `viewport`. After that, Gardener tests `task pending AND every pack track absent`; a quiet yearly track or a settled task result makes that false while other reads still wait. Reproduce both source orders from the unsettled inputs. Mount headings and reserved frames before the clock, but no dated plot before the UTC span exists. Give each Council report, Gardener task read and each planned pack period its own standing. If nothing can be shown yet, hold the frame; once any usable part is ready, draw it and name the still-pending parts next to their lanes without drawing empty/checked marks for them. A completed check, including a real empty check, may say what it established. An omitted or failed check is not pending or checked; keep partial notes and existing count/file budgets. Use the same `Reserved` loading on configured judge panels. | Empty yearly evidence cannot end the daily/task wait. A Council answer and then a verified receipt can appear while independent parts are held. `Loading chart data` stays local to the pending evidence; an empty, failed or limited pack never paints a no-write fact. Preserve existing selected day, quiet/absent/failure distinctions, and only retry the failed or incomplete read where actionable. | Susan, [Operations owner](../docs/architecture/publishing/what-operations-draws.md) |
| D5 | - | **One pattern, not a progress animation.** `RouteStatus` owns one polite status and the configured delayed shimmer; `Reserved` keeps the plot's space and supplies the same loading words. An inert no-script frame carries no dates, bars or numbers. Fetching/reading remains a single milestone when the door cannot separate network, worker and query work. Say `Preparing chart data` only for an observable, separately pending preparation after receipt; synchronous reducers go straight to their rendered/settled state. Draw available data or show its real settled state when ready, never a countdown to paint. Reuse matching settled values from the existing query and footer memos: allow the bounded `createQueryWindow` entry to expose its settled value alongside its promise, not in a second cache. Coalesce immediate reuse before the first busy paint, with no minimum wait or new timer. Keep the existing read-session, range, request identity, eviction and retry guards. Reduced motion keeps the still frame and words. | On a genuinely cold read see the frame and words, then shimmer only after the configured delay; a matching warm answer is the first visible result, with no loading flash or successful-record refetch. A real retry still names its wait; a failed part stays named if other parts are pending. | Susan, [loading owner](../docs/concepts/console-design/how-a-console-chart-gets-its-data.md#6-a-panel-degrades-it-never-white-screens) |
| D6 | - | **Adoption boundary.** Pipelines native queries (`console/+page.svelte`), Summaries (`console/model/+page.svelte`), Voices (`console/voices/+page.svelte`), Hardware (`console/machine/+page.svelte`) and primary Judgement (`console/judgement/JudgeObservations.svelte`) already use `RouteStatus` and reserved native frames. Inherit the shared behavior; keep separate query groups, endpoints, partial warnings and retries. Build-ready Pipelines, Summaries, Voices and Judgement views never enter native loading; their data is already held. Row 2 adopts the workbench and optional Judgement reads. Row 5 applies the same local pattern to Hardware's CPU/cache metadata and article-cost inputs without holding their ready siblings. The rollout is not Console-wide until those rows land. | The representative Pipelines journey still shows held native frames without clearing published cards or accepting a late old-window response. Confirm each existing caller has no route-level gate that hides a ready independent panel. | [Console delivery](../docs/architecture/publishing/console.md#rendering-direction), Susan |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Wait for all Operations reads, or release the whole panel on the first result | The former holds ready evidence; the latter is the current false-ready state. | Either more time before the first useful reading or ambiguous pending and checked lanes. | Susan |
| E2 | Spinner, synthetic progress percentages or a minimum skeleton time | None can tell whether a query is fetching, computing or already ready. | Motion and a longer wait without a measured milestone. | [Shell states](../docs/concepts/ui-shell.md#every-page-handles-five-states) |
| E3 | Add a second window, change the preset, or put dates back in the toolbar | Loading does not change the mounted choice or make the source endpoints comparable. | A larger header and another state lifetime or false date to reconcile. | [Window owner](../docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md) |

## 3. Workbench and trial-chart adoption

### Row #2 - Finish loading adoption in the workbench and trial charts

- **Scope:** Adopt the shared state and frame in the Data explorer workbench and the optional Judgement trial charts without changing when they query or what the controls do.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/lib/components/Reserved.svelte`
  - `frontend/src/lib/components/RouteStatus.svelte`
  - `frontend/src/lib/console/waiting.ts`
  - `frontend/src/lib/console/judge-trial-read.svelte.ts`
  - `frontend/src/styles/app.css`
  - `frontend/src/routes/console/data-explorer/+page.svelte`
  - `frontend/src/lib/console/explorer/RunStatus.svelte`
  - `frontend/src/routes/console/judgement/JudgeDrawIntervals.svelte`
  - `frontend/src/routes/console/judgement/JudgePairEvidence.svelte`
  - `frontend/src/routes/console/judgement/JudgePoolHistogram.svelte`
  - `frontend/src/routes/console/judgement/JudgeVerdictHeatmaps.svelte`
  - `frontend/src/routes/console/judgement/JudgeCutoffDiagnostics.svelte`
  - `frontend/tests/console-data-explorer-still.spec.ts`
  - `frontend/tests/console-judge-visual-trial.spec.ts`
  - `docs/architecture/publishing/data-explorer-state.md`
  - `docs/architecture/publishing/console.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-data-explorer-still.spec.ts --spec console-judge-visual-trial.spec.ts --spec console-waiting.spec.ts`. Extend the existing Explorer journey: hold its real registry, open a linked question without running it, release the registry, then inspect one actual chart request and its warm Table/Chart switch. Verify the saved answer's scope is unchanged by draft edits. Inspect one affected Judgement trial with held evidence while the ordinary charts remain readable. **CI:** A8, including logic for trial states and workbench rendering.
- **Oracle:** Match every visible wait to an already-started operation, and each ready view to its own settled data, with no new request on an already available answer. This does not measure work inside a query or expand the trial's read span.

Table F - Decisions and focused outcome checks

| Id | Outcome | Decision | Focused check | Authority |
| --- | ---: | --- | --- | --- |
| F1 | 11 | **Finish explicit adoption.** Explorer already has a polite `RunStatus` and reserved workbench regions, but the Chart and Table use anonymous `answer-state shimmer` blocks only while `running`. Registry startup says what is loading in the existing status; an idle result says to press Run, not that chart data is loading. Keep prospective cost, refusal, retry/Refresh and local-only availability. Once a Run starts, the Table names the query work and the Chart uses the shared `Loading chart data` frame inside its existing reservation. A chartable answer draws immediately from its held rows. Judgement's enabled draw intervals, pair evidence and score pool use the same local frame for requested evidence; offscreen, unrequested and declined work is not loading. Reserve the affected plot only and keep the saved score pool visible if a reference is still preparing or unavailable. No route-wide loading trigger for optional work. | Slow first registry load reserves the workbench without suggesting Run started. A cached answer switches tabs with no flash, query or geometry jump. One held trial result cannot hide ready Judgement plots; deferred trial setup is not mislabelled as an active fetch. | Susan, [Explorer state](../docs/architecture/publishing/data-explorer-state.md), [Judgement owner](../docs/architecture/publishing/console.md#judgement-draws-the-published-merges-and-the-holdout-labels) |

Table G - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Put the workbench under a route-wide chart loader or auto-run at startup | A registry is not an answer, and a linked question is not an instruction to run it. | Lost use of idle and local-only controls and an unrequested query. | [Explorer state](../docs/architecture/publishing/data-explorer-state.md) |
| G2 | Eagerly ask for optional trial evidence to make every chart load together | Independent readiness is useful and trial work is intentionally bounded and deferred. | Extra reads before the primary charts are useful, including for operators who never inspect the trial. | Susan |

## 4. Pipelines visual evidence

### Row #3 - Draw visual-flow shares and dated chart-type counts

- **Scope:** Make the existing drawing flow readable in counts and shares and replace its chart-type table with dated bars, retaining the already-shipped Pipelines readings.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/+page.server.ts`
  - `frontend/src/routes/console/+page.svelte`
  - `frontend/src/lib/server/payload.ts`
  - `frontend/src/lib/server/chart-days.ts`
  - `frontend/src/lib/console/pipelines/drawing-flow.ts`
  - `frontend/src/lib/console/pipelines/chart-drawing.ts`
  - `frontend/src/lib/console/pipelines/ChartDrawing.svelte`
  - `frontend/src/lib/console/pipelines/ChartTypeHistory.svelte` (new)
  - `frontend/src/lib/charts/d3/Flow.svelte`
  - `frontend/src/lib/charts/d3/dateSeries.ts`
  - `frontend/src/lib/charts/d3/DateSeries.svelte`
  - `frontend/tests/charts.spec.ts`
  - `frontend/tests/console-flow.spec.ts`
  - `frontend/tests/console-chart-days.spec.ts`
  - `frontend/tests/console-charts-rule.spec.ts`
  - `frontend/tests/console-pipelines-components.spec.ts`
  - `frontend/tests/console-pipelines-nothings.spec.ts`
  - `frontend/tests/console-run-health.spec.ts`
  - `frontend/tests/support/console-sources.ts`
  - `docs/architecture/publishing/how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md`
  - `docs/architecture/publishing/what-the-pipelines-route-draws.md`
  - `docs/concepts/console-design/the-rules-every-console-chart-obeys.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec charts.spec.ts --spec console-flow.spec.ts --spec console-chart-days.spec.ts --spec console-charts-rule.spec.ts --spec console-visual-attempts.spec.ts --spec console-pipelines-components.spec.ts --spec console-pipelines-nothings.spec.ts --spec console-published.spec.ts --spec console-site-size.spec.ts --spec console-run-health.spec.ts --spec console-failure.spec.ts`. Replace obsolete table and flow-label assertions in place rather than dropping the covered facts. Review one populated width and its narrow flow/list representation, including a real tap and keyboard selection. Check the widest configured calendar with rare types and partial records; axes thin labels, not records. Confirm route output adds neither private row identities nor a browser fetch. **CI:** A8, including count/coverage, flow geometry, existing cost and failure logic, and the published-data boundary.
- **Oracle:** Reconcile every displayed stage, branch, bar and exact readout to its counted inputs and known-day mask. This proves arithmetic and presentation of the bounded records, not one-to-one article progression through the stages or a conversion rate.

Table H - Decisions and focused outcome checks

| Id | Outcome | Decision | Focused check | Authority |
| --- | ---: | --- | --- | --- |
| H1 | 3 | **Retain At a glance.** Keep the unboxed addressed heading and two equally weighted sibling cards. Articles published is first, including on narrow screens. Each uses its own total, plot and reading; the visual card keeps the existing rendered-chart cohort. An absent day is not an observed zero. | Each card total equals its own recorded bars, not the other card's cohort. Verify order in the existing publication view and its narrow stack. | [Pipelines owner](../docs/architecture/publishing/what-the-pipelines-route-draws.md) |
| H2 | 4 | **Retain the digest-only cost estimate.** Use the last run per held manifest, its assembly `site_bytes` and `completed_at`, and positive published-article days with a measured immediate held predecessor. Keep signed daily costs, median/spread and window delta. Select the most recent valid dated size by run completion, not digest or build date. Estimated publishing days are remaining bytes to the existing reference divided by the product of the two medians from the same paired days: bytes per article and articles per publishing day. Keep the approximate article equivalent subordinate; no estimate without a dated size and positive rate, and no negative estimate at or above the reference. | Preserve the paired-days, missing predecessor, backfilled completion and negative-change cases. The estimate is not built-site runway or a calendar date. | [Digest payload owner](../docs/architecture/publishing/console-site-size.md) |
| H3 | 5 | **Retain readable cost values and one Run health explanation.** Keep paired value-size and leading tokens on the wrapped cost and the existing summary-time value. Run health sums planned/failed over runs, counts distinct articles readers received, draws published divided by planned and one square per run. Keep both figures' shared day slots, selection, per-run detail and one strip. | Verify computed leading comes from the paired token. Select a day where summed run counts differ from distinct publications; the shared strip and squares explain their own populations. | [Run health owner](../docs/architecture/publishing/what-the-pipelines-route-draws.md#run-health-is-one-panel-the-days-articles-and-every-run-under-them) |
| H4 | 7 | **Retain failure reasons.** Keep the chart and its identity-free reason ranking beside one another when they fit and in that order when stacked. The selected-stage failed row contributes once: recorded rule, otherwise error code, otherwise `Reason not recorded`. Preserve key separation, plain known-code labels, unknown recorded codes, the cap and its tail count, and independent states. The stage stack still divides failed rows by all recorded rows, not distinct articles. | Rule/code collision, code-only and neither reconcile with the failed stage rows; switching the stage does not change the stack or its divisor. | [Pipelines failure meaning](../docs/architecture/publishing/what-the-pipelines-route-draws.md#what-is-failing-by-stage) |
| H5 | 12 | **Ship the Sankey with shares.** The wide `ChartDrawing` Sankey currently prints counts only; the stepped list computes whole shares separately. Build one reading for both. Assembly's `run.json` supplies recorded reach (`items_routed` plus legacy `items_prefiltered`), decisions received (`items_routed`, not an independent model-call counter), and chart intents (`charts_drafted`). The final `digest.json` supplies rendered chart references, not verified asset types. One eligible UTC day has a readable final digest and a nonempty manifest whose runs explicitly record all three valid nonnegative counts; a written zero is zero recorded work at that counter. Keep this availability in a transient view before `chartDays` applies its legacy defaults. Do not change the rule, At a glance or daily-table arithmetic. On the figure, name the positive total and complete-day coverage out of selected days. Print **count and percent of the same recorded reach** on each stage and terminal branch, in two lines. Allocate whole percentage points across the disjoint terminal counts by largest remainder, breaking ties in stage order; carried shares sum their terminal allocations. Label rounding and use `under 1%`/`over 99%` at the display boundary rather than a false zero or full share. Readout and widths use unrounded counts; tap and keys give the exact numerator and denominator of each outcome. No alternate branch denominator: the separate retirement rate still divides by published articles. With no complete days, zero reach or gains between stages, show the reason and available independent counts and coverage instead of a Sankey or shares. Keep the daily disclosure and label the drafted-to-published branch as a difference in counts, not proven rejection or a match of items across dates. | Reconcile a six-reach example with terminal counts of one, one, one and three: the full displayed split adds to 100%, and its exact counts remain 1/6, 1/6, 1/6 and 3/6. Include a tiny nonzero branch, an unmeasured day and a non-conserving window. Tap a branch and read the same facts by key; narrow and wide agree. Keep the shared Flow behavior for callers not opting into these labelled shares. | Susan, [drawing owner](../docs/architecture/publishing/how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md), [manifest writer](../backend/idhazh/assemble.py) |
| H6 | 13 | **Ship UTC-day bar small multiples by chart type**, Proposed above Published under the same directly labelled type and dates. Use stable `DRAWABLE` order, append other valid recorded labels deterministically, and keep rare types with evidence. Stage order and direct words carry identity without a large key: use the same measurement ink, outline vs solid. Use one zero-based count scale within a type, unless the existing 20:1 rule requires two labelled domains; do not compare heights across types with different scales. Use daily slots even at the widest preset: the inputs are daily and each stage row needs room for only one mark per day. Keep the table's existing selected publication calendar, make the new bars in the browser, and reuse single-series bars in `DateSeries`, `dayTicks` and shared date selection. Provide one reading per type and selected date, reachable by tap, keys and hover. A measured zero has a baseline mark; a missing day has no bar and is named in the reading and coverage. Use compact notes for zero-only or unavailable types, each on its own stage's coverage, not an empty plot or a guessed zero. Replace the `chartTypeCounts` table projection with dated cells and stage-specific known-day counts from `chartTypeDays`. Retain exact stage totals when complete and label recorded subtotals otherwise. Keep Saved by worker in the standing facts, not a third plot. The packed attempt record's `planned_type`/`rendered_type` count only settled decisions received by assembly after the existing run/item and asset match. Published counts verified chart assets in the final edition and inventory. The existing matcher accepted 25 Nov (81 proposed, 39 saved, 39 published) and 26 Nov (61 proposed, 30 saved, 30 published) using the daily attempt packs and edition assets. The attempt index stops on 26 Nov; 28 Nov has 34 published, with no proposal or save count. They can share a date axis, not a denominator or tracked conversion. | Use a replacement, a known unused type, a date missing only attempts and an unreadable published asset. Show the valid published bar when attempts are missing; show no published bar when verification is unavailable. Tap and keys read the same exact counts and coverage. Existing `DateSeries` callers keep their present axes, zero semantics and selections. | Susan, [chart-type owner](../docs/architecture/publishing/how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md#chart-types-are-counted-at-three-different-points), [shared chart rules](../docs/concepts/console-design/the-rules-every-console-chart-obeys.md) |

Table I - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | One denominator per ribbon, percent in a tooltip only, or an implied conversion funnel | Changing bases breaks the visual sum, hover excludes phones, and the counts do not track one set of articles. | Exact ratios become harder to compare, or a new bounded cohort contract is needed to support conversion. | Susan |
| I2 | Group all types and stages in each date slot, stack proposed and published, or use one global scale | Packed groups hide rare types at wide presets; stacked stages are not additive; the dominant type makes small real counts look like zero. | Grouping would need extra width or dropping types; a stack or global scale buys less space at the cost of misreading the data. The chosen facets spend vertical room and require reading labelled axes for cross-type counts. | Susan |
| I3 | Weekly roll-up, interpolation or zeros for missing days | The bounded sources already resolve to UTC days and have different gaps. | Weekly sums hide changes and coverage holes; filling gaps fabricates records. | [Drawing owner](../docs/architecture/publishing/how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md) |

## 5. Operations evidence

### Row #4 - Name LLM Console and distinguish reported outcomes

- **Scope:** Rename only the visible Council overview and distinguish reported failure, deadline and activity without giving the workflow a verdict or hiding its judge and Gardener evidence.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/operations/CouncilRunsPanel.svelte`
  - `frontend/src/routes/console/operations/CouncilJudgeChart.svelte`
  - `frontend/src/lib/console/council-runs.ts`
  - `frontend/src/lib/charts/d3/DateTileGrid.svelte`
  - `frontend/tests/console-panel-queries.spec.ts`
  - `frontend/tests/console-operations-loading.spec.ts`
  - `docs/architecture/publishing/what-operations-draws.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec console-panel-queries.spec.ts --spec ledger-door.spec.ts --spec console-operations-loading.spec.ts`. Extend the existing Council and Gardener reducer cases; retain the real footer/budget check. Inspect the heading, step lanes, always-visible judge panels and a selected day's Gardener reason groups, with the narrow date control where space requires it. Confirm absent Council data does not suppress Gardener. **CI:** A8, including the Operations reducers and static read boundary. No workflow or API query as a gate.
- **Oracle:** The same returned facts drive each mark, label and date reading; the check reconciles competing outcomes without crossing a cohort or disguising absent evidence. It cannot certify the outcome or schedule of a workflow invocation.

Table J - Decisions and focused outcome checks

| Id | Outcome | Decision | Focused check | Authority |
| --- | ---: | --- | --- | --- |
| J1 | 8 | **Retain the Council workflows and always-visible judges.** Council stays first. Keep Prepare work, Judge parts and Combine results mapped to `select_judge_work`, `evaluate_work_part`, `combine_judge_results` on each step's own `started_at` UTC day. Keep configured and valid reported judges visible directly below, including explicit empty or unavailable states. Per-judge parts and combine keep cohorts separate by judge, digest, run and retry and use the first recorded step day for each cohort. No attempt selector, links or renamed producer IDs. Outcome 14 qualifies the overview's generic activity mark only. | With an older digest and steps crossing midnight, check the two execution days; a part from another judge or retry cannot complete the selected cohort. A readable empty window differs from an unavailable read. | [Council producer](../docs/architecture/publishing/llm-council.md#the-venue-keeps-its-own-record-of-every-unit-it-ran) |
| J2 | 9 | **Retain Gardener task evidence.** Non-preview stops belong to their `work_ended_at` UTC day: Deferred amber triangle, Limit reached hollow neutral circle, explicit failure red square; blue diamonds retain recovery. No links spanning adjacent tiles. Same-day readout gives counts and groups by task and recorded reason, including a ceiling with no fault. `packed-file-unreadable` is Deferred, not failure. Keep verified footer timestamps, receipts, read limits, partial evidence, recovery/resume/cleanup and preview distinctions. | Reconcile adjacent repeated deferrals, an explicit limit/failure, a preview and a verified write or recovery. A deferral and a write on one day both survive; the preview does not become applied activity. | [Operations owner](../docs/architecture/publishing/what-operations-draws.md), [Gardener stop contract](../docs/architecture/publishing/idhazh-gardener.md#what-stops-a-shard) |
| J3 | 14 | **Ship `LLM Console` as the overview heading**, with its accessible name aligned. Keep Operations navigation, route title, `council-runs` anchor, config, query and producers intact. In each step/day cell an explicit `failed` report takes the failure shape, otherwise a `stopped_on_deadline` report takes the deadline shape, otherwise a completed step makes a neutral reported mark. The selected-day text names any coexisting reported outcomes. Explicit `nothing_to_do` without substantive reports stays outlined; a readable no-report cell stays a dash, and an unavailable read does not paint a no-report calendar. With partial inputs qualify silence and keep known marks, not an implied full absence. Use existing semantic success green **only** on an explicit `completed` part or combine in the named judge panel, with the visible label/readout saying what completed. A completed prepare, part, combine or set of returned files does not establish workflow success or publication; no green workflow tile is drawn. | One cell with a completed and a failed report keeps both in inspection and visibly signals failure, not success. Check deadline, no-work, readable no-report and refused inputs separately. The judge detail can show a completed combine with a missing part and must not imply the attempt or workflow was complete. | Susan, [Council contract](../backend/idhazh/contracts/council_run_record.py), [Operations owner](../docs/architecture/publishing/what-operations-draws.md) |

Table K - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Make any reported step or successful combine a green workflow tile | The collector writes unit outcomes, not a complete workflow or publication receipt. | False reassurance during partial, stopped or unfiled work; a workflow verdict needs the evidence in B3. | Council contract |
| K2 | Treat a silent cell as a missed run, or join repeated Gardener deferrals | A gap says no report arrived; adjacent stops are not evidence of continuous work. | A schedule or interval record that the current inputs do not supply. | [Operations owner](../docs/architecture/publishing/what-operations-draws.md) |

## 6. Hardware comparisons

### Row #5 - Make Hardware comparisons visible and readable

- **Scope:** Make the raw phase comparison always visible and replace text-heavy cost and prompt-dot presentations with readings whose units, capacity and sample are legible at a glance.
- **Files touched:**
  - `TODO/20261128-console-clarity-plan.md`
  - `frontend/src/routes/console/machine/+page.svelte`
  - `frontend/src/lib/console/machine/MachineCharts.svelte`
  - `frontend/src/lib/console/machine/MachinePhases.svelte`
  - `frontend/src/lib/console/machine/ArticleCostPanel.svelte`
  - `frontend/src/lib/console/machine/article-cost.ts`
  - `frontend/src/lib/console/machine/ContextHeadroomPanel.svelte`
  - `frontend/src/lib/console/machine/summary-context.ts`
  - `frontend/tests/chart-types.spec.ts`
  - `frontend/tests/console-machine-data.spec.ts`
  - `frontend/tests/console-article-cost.spec.ts`
  - `frontend/tests/console-machine-journey.spec.ts`
  - `docs/architecture/publishing/console-machine.md`
  - `docs/concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md`
- **Acceptance gates:** **Local:** A8; `npm run test:changed -- --spec chart-types.spec.ts --spec console-machine.spec.ts --spec console-machine-data.spec.ts --spec console-article-cost.spec.ts --spec console-machine-journey.spec.ts`. Extend the one Hardware journey: no disclosure click to see CPU/L3 bars; confirm the fixed-work ranking remains above them, the cost ranges show units, and a mixed-capacity date shows separate readable comparisons and exact values. Verify narrow fit and one held or failed optional host answer while usable item readings remain available. **CI:** A8, including pure reducer and rendered-chart cases. Keep the existing native recording and packed-window checks.
- **Oracle:** Every mark can be reconstructed from its own dated source, unit and cohort. No stack joins unlike quantities or changes an unknown into zero. This does not establish an exclusive host cost, a direct CPU causal effect, or actual space used by the reply.

Table L - Decisions and focused outcome checks

| Id | Outcome | Decision | Focused check | Authority |
| --- | ---: | --- | --- | --- |
| L1 | 15 | **Ship the existing `Measured time by CPU and L3 cache` comparison in normal flow.** Replace `MachinePhases.svelte`'s disclosure with an in-panel heading and keep its stacked phase means below the run-adjusted medians/p90 in `Time for the same work by CPU`. `slowerMachines` compares a fixed token workload by CPU against each run's own reference; the separate daily same-work trend stays where it is. `machinePhases` uses `shardPhases`: qualifying paired prefill/decode clocks and fresh-input/output token work, joined by dated run/task/shard/attempt before grouping CPU and exact reported L3 bytes. Each phase is total phase seconds divided by qualifying articles in the group; keep sample/shard counts, weighted tokens per second, missing and conflicting labels and exclusions. Keep the chart's own frame visible while host metadata loads; the adjusted comparison is not blocked. Failed metadata is not evidence that L3 was unrecorded; retained item readings may still draw with explicit unavailable metadata. | Input with one CPU at two cache sizes and an unequal article count per shard still yields separate, article-weighted means. The adjusted view and the raw chart answer different questions; neither depends on clicking a fold. | [Hardware owner](../docs/architecture/publishing/console-machine.md), [phase meaning](../docs/concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md#design-rationale-show-hardware-phase-means-without-mistaking-them-for-cpu-speed) |
| L2 | 16 | **Ship compact, labelled range plots for `What one article costs the machine`.** Promote the existing min/median/max geometry from thin tracks behind paragraphs to three directly labelled horizontal plots: span between observed ends, distinct p50 line, values and unit beside each track, zero guide for signed memory. Do not share lengths or add across unlike units/cohorts. Host busy processor-seconds per article uses recorded busy share times matched logical processors times item seconds: print matched of eligible busy/clock rows. Model seconds per article is recorded prefill plus decode; show complete pairs out of returned item rows. Signed MiB is the change between consecutive indexes in a shard, not total resident memory: show measured transitions and contributing shards/attempts, not an article coverage percentage. The query already supplies `attempt`; pass it to the memory reducer's existing `shardKey` so it cannot take a delta across two known retries; keep retained unstamped rows separate and qualify their evidence. Keep the runner-hour capacity equivalent subordinate and conditional on positive measured cost, not a throughput estimate. Use short visible denominators and shared exact readings. Let ready model and memory draw when the host input is pending or refused; give the processor range its own waiting, unmatched, missing or measured-zero state. Keep available item readings when the optional host answer is unusable, and keep lost-day notes. | Use a recorded busy zero, an unmatched host, unequal model/processor sample sizes, negative/zero memory steps, unmeasured rows and consecutive indexes from different attempts. Confirm exact limits, median and counts, with no cross-attempt step or zero-filled missing measurement. | Susan, [retained Hardware measurements](../docs/architecture/publishing/console-machine.md#the-retained-measurements) |
| L3 | 17 | **Ship a peak capacity bar and daily used/left bars for `Summary prompt use and room left`.** Use the existing target-bar geometry in neutral measurement styling for `Largest measured prompt share`: the single highest prompt/slot share in the window, labelled with its UTC day, tokens used, slot capacity, and tokens left before reply or over capacity. Below it, one dated bar plot per distinct recorded slot size, sorted by capacity, uses shared UTC slots and a zero-based token domain that fits all labelled capacities and any excess. Draw observed daily p90 use against the capacity: used within the slot plus neutral room, and a separately marked excess beyond the capacity when present. Multiple slot sizes on one day stay in separate labelled plots, not averaged or ordered within the day. Pair positive finite `summary_input_tokens` with `n_ctx_configured / n_parallel` from that row, requiring both settings positive and finite. Compute observed nearest-rank p90 per day and capacity, not across slots or the whole window. Print paired/recorded counts and exact used, slot and remaining/excess on day selection. No pair means a gap; a positive prompt with no slot still counts for coverage. Keep the positive-prompt distribution and explicit extraction-cut detail in their disclosure. | With nine 60-token prompts and one 140-token prompt in 100-token slots, the daily p90 leaves 40 tokens while the individual peak exceeds its slot by 40. On the same day a 210-token prompt in a 200-token slot gives that size its own p90 excess of 10 tokens. Add a later exact fit, a prompt without settings and a missing day. Zero room is a fit; no pair does not imply room. | Susan, [Hardware headroom](../docs/architecture/publishing/console-machine.md#what-may-not-be-pooled), [shared scale rules](../docs/concepts/console-design/the-rules-every-console-chart-obeys.md#thirteen-rules-hold-for-every-chart-on-this-console) |

Table M - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Leave raw CPU/L3 behind a fold or overlay raw means and adjusted percentiles | The fold hides the requested evidence; the overlay implies one workload, statistic and cohort. | An extra action, or a false CPU-speed comparison even when the numbers are correct. | Susan, [phase meaning](../docs/concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md#design-rationale-show-hardware-phase-means-without-mistaking-them-for-cpu-speed) |
| M2 | Keep the three costs as prose, combine them in a stack, or use a run total divided by article count | Prose hides the spread; the measures cannot be added; a run total conceals the direct measured sample. | Lost variance, an invalid common unit or a new question about budget rather than measured work. | Susan |
| M3 | Keep mixed-day dots, use one average slot or clamp prompt use at capacity | Dots hide remaining room, a mean slot may not exist, and a clipped value hides the closest-to-limit finding. | Split plots take vertical room, but an average or clipping would remove the independent capacities or overflow the operator needs to see. | Susan, [Hardware owner](../docs/architecture/publishing/console-machine.md) |
