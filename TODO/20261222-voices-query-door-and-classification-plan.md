# Voices: classification and feed health through the query door

**Last Updated**: 2026-12-26
**Level**: 5 for Row 9 (a persisted contract) and Row 12 (a model prompt); 3 for every other row

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | The Voices route draws classification and feed health from build-time reads that make its first render slow and put a second counting basis on the route. This plan moves those readings to the declared-query door with the live panel controls, replaces the text-heavy panels with time-series visuals, and tracks what has landed, been decided or is open. |
| Hard scope - in | Voices route: Voices tab, Classification tab, Ranking tab. Reads through `frontend/src/lib/console/queries/voices.ts`. Pin, hover readout, per-panel refresh and query popover from the live panel utilities. Top voices per day. Visuals for feed health, fetch time, source health and yield. Section and tag columns on the item-health row (after sign-off). Kind colours in the appearance config. One stance question reworded. |
| Hard scope - out | See the table below. |
| ESCALATE triggers | Row 9 and Row 12 (Level 5): stop for sign-off and, for Row 12, the eval named in that row. A need for a new ledger, or for Work to read Assemble output or the reverse. A merge resolution that changes the behaviour of `Panel.svelte`, `PanelActions.svelte` or `DateSeries.svelte`. A Voices first render that is not faster than the build-time read it replaces. Row 6 meeting the choice between interim and absent Sections and Tags charts. |
| Chosen strategy | Every Voices number is read through a declared query with the live panel controls; item-health gains columns only for what the door cannot already reach; each slice ships as its own pull request cut from current main. Fowler (door and contracts), Susan (visuals). |
| Execution | Autonomous orchestrator per docs/how-to/execute-a-plan.md. Parallel N = 2: most rows share the Voices route and its page, and the build machine is shared. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 2 rows in flight (rows share the Voices page; the machine is shared), refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0. AUTHOR-AND-STOP until the user authorizes.

| What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- |
| Daily article volume on Voices | Nothing is lost: Pipelines' `Run health` panel already draws published against planned, by day and run, at the top of that route | A volume reading that `Run health` cannot show |
| Finding why no tag is ever assigned | The Tags chart stays empty after Row 10: no sampled published day carries a tag | A labeler plan that measures, per lens, how many items clear the lens floor and the margin the decision script applies |
| A new ledger for classification | None while item-health carries the columns | Row 9 finding that a list-valued tag cell cannot be carried by the row family |
| Backfilling section and tag history | Charts fill from the first row written after Row 9; earlier days stay blank | A one-time Gardener task reading published day payloads and writing the columns; it reads Assemble output from a ledger task, so it needs its own plan |
| The Work and Assemble decoupling | Rows here must not add a read between the two stages | Plans already in flight on main |

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Name the shared run and day grain constant | - | A | DONE #2803 | friendly-spork | #2803 | - |
| 2 | Retire the source-cut panel and its query | - | A | DONE #2799 | friendly-spork | #2799 | - |
| 3 | Retire the dead source-cut helpers | 2 | B | DONE #2799 | friendly-spork | #2799 | - |
| 4 | Share the stack and pin chart options | - | A | DONE #2803 | friendly-spork | #2803 | - |
| 5 | Add the Voices tab bar with a Ranking tab | 2 | B | DONE #2801 | friendly-spork | #2801 | - |
| 6 | Read classification through the query door | 4, 5 | C | DONE #2803 | friendly-spork | #2803 | - |
| 7 | Read the feed record through the query door and drop the build-time seed | - | C | DONE #2815, #2818 | friendly-spork | #2815, #2818 | - |
| 8 | Draw fetch time, source health and yield as time series | 7 | C | PENDING (source health and yield shipped #2824; fetch time has no per-day clocks to draw) | friendly-spork | #2824 | - |
| 9 | Carry section and tags on the item-health row | 6 | D | PENDING | - | - | - |
| 10 | Draw Sections and Tags through the query door | 6, 9 | D | PENDING | - | - | - |
| 11 | Move the article kind colours into the appearance config | 6 | E | DONE #2803 | friendly-spork | #2803 | - |
| 12 | Reword the personal-sphere stance question | - | F | PENDING | - | - | - |
| 13 | Close the design options strip | 6 | E | COLLAPSED (the Classification tab ships no strip; the key alone names the unclassified share) | - | - | - |
| 14 | Draw the worst feeds as a feed by day matrix | 7 | C | DONE #2820 | friendly-spork | #2820 | - |
| 15 | Draw the top voices per day on the Voices tab | 6 | C | DONE #2810 | friendly-spork | #2810 | - |

## 2. Row 1 - Name the shared run and day grain constant

- **Scope:** One exported constant names the window length from which run-level marks collapse to one summary per day; the Operations and Model clustering charts import it.
- **Files touched:** `frontend/src/lib/console/project-run-day-series.ts`, `frontend/src/lib/console/model/story-cluster-charts.ts`, `frontend/src/lib/console/operations/corpus-charts.ts`.
- **Acceptance gates:** Local: the project test selector over the specs that import these three modules, and the Console type check. CI: the selected application checks.
- **Oracle:** Both charts collapse at the same window length as before the change: a window of that many days draws one column per day and one day fewer draws runs. It cannot settle the slot-width half of the rule, which the constant does not cover.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | A named constant replaces the repeated literal; no behaviour moves. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Leave the literal in each chart | The Voices charts need the same threshold and a third copy drifts silently. | Three edits whenever the threshold moves; measure by searching for the literal. | Fowler |

## 3. Row 2 - Retire the source-cut panel and its query

- **Scope:** Remove the per-source truncation range panel, its declared query, its inventory entries and the prose that describes it.
- **Files touched:** `frontend/src/lib/components/SourceCutRange.svelte` (delete), `frontend/src/lib/console/voices/SourceCutsPanel.svelte` (delete), `frontend/src/lib/console/voices/source-cuts.ts` (delete), `frontend/src/lib/console/queries/voices.ts`, `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/routes/console/voices/+page.server.ts`, `config/console/voices.json`, `backend/tests/contracts/test_panel_queries.py`, `frontend/tests/appearance-config.spec.ts`, `frontend/tests/console-voices-journey.spec.ts`, `frontend/tests/support/console-expect/console-window/voices.ts`, `frontend/tests/support/console-expect/console-frame/voices.ts`, `frontend/tests/support/console-sources.ts`, `docs/architecture/publishing/console-truncation.md`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`, `docs/concepts/console-design/what-the-quality-and-source-panels-draw.md`, `docs/concepts/console-design/the-rules-every-console-chart-obeys.md`.
- **Acceptance gates:** Local: the panel-query inventory test, the appearance-config spec, the Voices journey spec and the Console type check, through the project test selector. CI: the selected application checks. Cut from current main: `+page.svelte`, `test_panel_queries.py`, `console-sources.ts` and `appearance-config.spec.ts` differ on both sides and the panel's slot sits in the page's slot registry there.
- **Oracle:** The panel ids in `config/console/voices.json`, its `judged` list, the console-expect inventories and the declared queries agree, and the backend inventory test passes with the query gone. It cannot settle whether anyone relied on the per-source reading.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The panel is removed, not hidden behind a flag. | Jony |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep it behind a default-off flag | A removed panel with live code is a second copy nobody reads. | Dead query and geometry stay in the build; measure with the search in Row 3. | Fowler |

## 4. Row 3 - Retire the dead source-cut helpers

- **Scope:** Delete the reductions, frame helpers and specs that only the removed panel used, and keep the test of the one helper that still has a caller.
- **Files touched:** `frontend/src/lib/console/model/work.ts`, `frontend/src/lib/charts/frame.ts`, `frontend/src/lib/charts/series.ts`, `frontend/src/routes/console/model/+page.server.ts`, `frontend/tests/console-voices-sources.spec.ts`, `frontend/tests/console-voices-cuts.spec.ts`, `frontend/tests/one-pass-reductions.spec.ts`, `frontend/tests/fixtures/one-pass-golden.json`, `frontend/tests/support/reduction-input.ts`, `frontend/scripts/test-groups.ts`, `docs/architecture/publishing/console-truncation.md`. Re-derive this list with a whole-tree search for `sourceCuts`, `SourceCut`, `CutCost`, `CapPoint`, `LengthRange`, `SOURCE_CUT_ROWS`, `capPoints`, `rowPitch`, `rangeMarks`, `capLabel` and `ROW_PITCH_MIN` before the row starts.
- **Acceptance gates:** Local: the specs above and the Console type check through the project test selector. CI: the selected application checks.
- **Oracle:** A search of the tree for the names in the scope finds nothing outside git history, and the one-pass golden still matches the reductions that remain, byte for byte. It cannot find a use built from a computed name.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Trim `console-voices-cuts.spec.ts` instead of deleting it: `labelGutter` still has a caller in the visual comparison module. | Fowler |
| 2 | Delete the golden's source-cut member rather than regenerating the whole fixture. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep the helpers for a future panel | Nothing reads them and a golden pins them. | The golden and two specs keep failing the day they change; measure by the search above. | Fowler |

## 5. Row 4 - Share the stack and pin chart options

- **Scope:** The shared date-series chart takes a stack order, shows a pin badge while another column is inspected and lets a legend name its subject, so a stacked chart can put its largest segment at the bottom and sentiment keep a fixed order.
- **Files touched:** `frontend/src/lib/charts/d3/DateSeries.svelte`, `frontend/src/lib/charts/d3/dateSeries.ts`, `frontend/src/lib/components/CompactChartKey.svelte`, `frontend/tests/chart-types.spec.ts`, `docs/concepts/console-design/the-mark-shapes-a-panel-may-reach-for.md`.
- **Acceptance gates:** Local: the chart-types spec and the Console type check through the project test selector. CI: the selected application checks. `DateSeries.svelte` and `chart-types.spec.ts` differ on both sides; cut from current main.
- **Oracle:** With a descending stack order, every column of a drawn stack has its tallest segment at the bottom; with the series order, the declared order holds in every column. It cannot settle how the same options read on a chart type this spec does not draw.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The largest share sits at the bottom of every stack; only sentiment keeps a fixed order, Positive below Negative. | Susan |
| 2 | Options are added to the shared chart, not forked into a Voices copy. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A Voices-only chart component | A second engine for the same marks drifts from the first. | A duplicate of the hover, pin and zero-mark logic; measure by diffing the two on the next chart change. | Fowler |

## 6. Row 5 - Add the Voices tab bar with a Ranking tab

- **Scope:** `/console/voices/` gets the same path-based tab bar Operations uses, and the saved-run panels that ignore the window move to `/console/voices/ranking/`, so the Voices tab holds only panels that follow the window.
- **Files touched:** `frontend/src/lib/console/voices/voices-tabs.ts` (new), `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/routes/console/voices/+page.server.ts`, `frontend/src/routes/console/voices/ranking/+page.svelte` (new), `frontend/src/routes/console/voices/ranking/+page.server.ts` (new), `frontend/src/routes/console/+layout.svelte`, `frontend/svelte.config.js`, `frontend/src/lib/console/route-console.ts`, `config/console/voices.json`, `frontend/tests/appearance-config.spec.ts`, `frontend/tests/console-voices-journey.spec.ts`, `frontend/tests/support/console-expect/console-window/voices.ts`, `frontend/tests/support/console-expect/console-frame/voices.ts`, `frontend/tests/support/console-sources.ts`, `docs/architecture/publishing/console.md`, `docs/architecture/publishing/frontend.md`, `docs/architecture/publishing/what-sits-above-every-console-route.md`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`, `docs/architecture/publishing/what-the-voices-tabs-draw.md` (new).
- **Acceptance gates:** Local: the appearance-config spec, the Voices journey spec, the console-frame and console-nav specs and the Console type check through the project test selector. Browser smoke of both tabs with the data file absent. CI: the selected application checks. `console.md`, `+layout.svelte`, `route-console.ts` and `+page.svelte` differ on both sides.
- **Oracle:** One titled group per tab, unique panel ids, and `judged` inside the drawn panels, so a panel that moved is drawn exactly once. It cannot settle whether readers find the saved-run panels on the new tab.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Sibling prerendered routes, not one `[[tab]]` route; the Voices page keeps its address. | Fowler |
| 2 | The route lists no rail anchors on a tab route, as Operations lists none. | Fowler |
| 3 | The ask for the newest-day panel moves to the Ranking route unchanged; no shared ask framework until a third copy exists. | Fowler |
| 4 | Ranking holds source health and yield, ranking discount, why chosen and retiring. | Jony |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | One `[[tab]]` route | It would move a prerendered page with its own tests and load. | One router and one load for every tab; measure by the first-render read it adds. | Fowler |

## 7. Row 6 - Read classification through the query door

- **Scope:** Article kind, sentiment and the five stances are read from the item-health ledger through one declared query, so the Classification tab reads the same record the rest of the route reads, with no build-time edition read.
- **Files touched:** `frontend/src/lib/console/queries/voices.ts`, `packages/common-contracts/src/item-health-column-readers.ts`, `frontend/src/lib/console/panel-read.svelte.ts` (new), `frontend/src/lib/console/voices/classification.ts` (new), `frontend/src/lib/console/voices/ClassificationPanel.svelte` (new), `frontend/src/lib/console/voices/tabs.ts`, `frontend/src/routes/console/voices/classification/+page.svelte` (new), `frontend/src/routes/console/voices/classification/+page.server.ts` (new), `frontend/src/routes/console/voices/ranking/+page.svelte`, `config/console/voices.json`, `frontend/scripts/test-groups.ts`, `frontend/tests/console-voices-classification.spec.ts` (new), `frontend/tests/appearance-config.spec.ts`, `frontend/tests/support/console-sources.ts`, `frontend/tests/support/console-expect/console-frame/voices.ts`, `docs/architecture/publishing/what-the-classification-tab-draws.md` (new).
- **Acceptance gates:** Local: the panel-query contract spec, the classification spec, the appearance-config spec and the Console type check through the project test selector. Browser smoke on desktop and a narrow view with the ledger files staged and with them absent. CI: the selected application checks.
- **Oracle:** The reducer, fed rows for one day that hold the same item in two runs, counts the item once per day, keeps it in each run, and gives the same totals as counting the day's distinct items directly. It cannot settle how many items a later run re-labels differently, which only a ledger read of a real day can show.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Reuse the live utilities: the day selection and pin chip for pinning, the shared readout and compact key for hover, `providePanelControls` and `panelReadQueries` for the per-panel refresh and the query popover, and the route's telemetry generation for a full refresh. A panel adds no refresh button of its own. | Fowler |
| 2 | One declared query with no filter on the ledger; the reducer keeps only rows whose outcome is ok because failed rows carry no classification. | Fowler |
| 3 | The counting basis is articles the model processed, once per day with the latest run winning a disagreement; run columns are numbered by run number with the console's run comparator, never by text. | Fowler |
| 4 | Stance axes are titled from the taxonomy question, and the five stance columns are spelled in the query and bound to the taxonomy by a test. | Fowler |
| 5 | The Classification tab ships Categories, Sentiment and Stances; Sections and Tags draw after Row 10. Whether an edition-based interim keeps them until then is open. | Editor |
| 6 | The classification columns move from the unread group to the reader group of the row contract's registry in the same change as the query. | Fowler |
| 7 | Time is on the x-axis, by run first and by UTC day, with a headline number that pins like the other console charts; 30 days or more draw by day only. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep counting published editions at build time | A second basis, a build-time read of every edition, and a slow first render. | Measure the first render of the route with and without the read. | Fowler |
| 2 | Edition-based interim for Sections and Tags | Two counting bases and two end dates on one tab. | Re-measure the difference in items per day between the ledger and the editions before choosing; remove at Row 10. | Fowler |
| 3 | A per-day classification aggregate published by the pipeline | A new persisted contract and producer for what the ledger already holds. | A contract, a writer and a reader; price it only if the door read proves too slow. | Fowler |

## 8. Row 7 - Read the feed record through the query door and drop the build-time seed

- **Scope:** Feed health and the failure panel read the feed record through a declared query. The page carries a per-run and per-day column summary and a short preview instead of the feed rows; they draw until the browser read answers, and without scripts.
- **Open:** The planner writes `feed-health-state` now and nothing writes `feed-health`, so the read points at `feed-health-state`; confirm its outcome values against the panel's states before the row starts.
- **Files touched:** `frontend/src/lib/console/queries/voices.ts`, `frontend/src/lib/console/voices/FeedHealthPanel.svelte`, `frontend/src/lib/console/voices/FeedFailurePreview.svelte`, `frontend/src/lib/console/voices/feeds-failed.ts`, `frontend/src/lib/console/voices/feed-health-ranks.ts` (delete), `frontend/src/lib/feed-health.ts`, `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/routes/console/voices/+page.server.ts`, `frontend/tests/panel-query-contracts.spec.ts`, `frontend/tests/console-voices-journey.spec.ts`, `frontend/tests/console-voices-feeds.spec.ts`, `frontend/tests/support/console-sources.ts`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`, `docs/architecture/contracts/state-ledgers.md`, `docs/architecture/contracts/persistence.md`, `docs/architecture/sources/health.md`.
- **Acceptance gates:** Local: the feeds and classification specs, the panel-query contract spec and the Console type check through the project test selector; browser smoke including the feed ledger absent. Measure the Voices document size and first chart before and after, on the same machine in the same session. CI: the selected application checks.
- **Oracle:** For a window of rows with failed, empty, refused and rested feeds across runs, the daily failing count equals the count the previous feed panel derived for the same rows, and the document carries no feed rows. It cannot settle how the feed record reads on days the packed archive does not hold.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The headline is feeds failing in one run or UTC day against the one before, lower is better; the stack draws failed and answered-with-nothing, refused and rested feeds are the not-failing share, as the feed record counts them. | Susan |
| 2 | The summary in the page draws the feed chart with the first paint, and the live read replaces it under the panel's loading beam. A chart that waited for the engine would appear later than the chart the old build shipped. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep the feed rows in the page and add the door read beside it | The document stays heavy and two reads of one record disagree on end dates. | Measure the document size and first chart; the rows are the cost. | Fowler |
| 2 | No summary; the chart waits for the browser read | The chart cannot draw before the query engine downloads and starts. | Measure the time to the first feed chart with and without the summary. | Fowler |
| 3 | Stack all four non-delivering outcomes | Constant refused and rested feeds fill the bottom and push the failures into thin top slices. | Re-draw on the committed feed record and compare the failing slice height. | Susan |

## 9. Row 8 - Draw fetch time, source health and yield as time series

- **Scope:** The text-heavy fetch-time, source-health and yield panels become time-series visuals on their tabs, each with the live pin, hover and panel controls.
- **Files touched:** `frontend/src/lib/console/voices/FetchTimePanel.svelte`, `frontend/src/lib/console/voices/fetch-time.ts`, `frontend/src/lib/console/queries/voices.ts`, `frontend/src/lib/console/voices/SourceHealthPanel.svelte`, `frontend/src/lib/console/voices/source-health.ts`, `frontend/src/lib/console/voices/RetiringPanel.svelte`, `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/routes/console/voices/ranking/+page.svelte`, `config/console/voices.json`, `frontend/tests/console-voices-fetch-time.spec.ts`, `frontend/tests/console-voices-sources.spec.ts`, `frontend/tests/console-voices-retiring.spec.ts`, `frontend/tests/support/console-sources.ts`, `frontend/tests/panel-query-contracts.spec.ts`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`.
- **Acceptance gates:** Local: the three Voices specs named above, the panel-query contract spec and the Console type check through the project test selector; browser smoke on both tabs. CI: the selected application checks.
- **Oracle:** The daily fetch-time split sums to the whole fetch time of the same rows for every day that has all its clocks, and a day with a missing clock draws as unknown, not zero. It cannot settle how the split reads for sources with partial clocks.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Fetch time adds the day to its query so it can draw by day; days without every clock stay unknown. | Susan |
| 2 | Source health and yield draw as one saved-run yield stack on the Ranking tab and say they ignore the window. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep the ranked lists in a collapsed disclosure | Readers lose the day-by-day change the lists never showed. | Measure by whether any reader path still needs the list; the disclosure costs one control. | Susan |

## 10. Row 9 - Carry section and tags on the item-health row

- **Scope:** The Work stage, which already decides each item's section and tags before analysis and builds the item's health row, writes both onto that row; Assemble's rows for items no worker settled leave them null. Older rows read as null.
- **Files touched:** `packages/common-contracts/src/schemas/item-health-row.schema.ts`, `services/digest-worker/src/build-digest-item-health-row.ts`, `services/digest-worker/test/build-digest-item-health-row.test.ts`, `backend/idhazh/contracts/item_health.py`, `backend/utilities/item_health_provenance.py`, `backend/tests/contracts/test_ledger_columns.py`, `backend/tests/contracts/test_schema_drift.py`, `frontend/src/lib/server/ledger-rows.ts`, `tests/fixtures/typescript-metadata/workflow-output-event.json`, `docs/architecture/sources/item-health.md`. Re-derive the list with a whole-tree search for a recently added classification column such as `stance_on_personal_sphere` before the row starts.
- **Acceptance gates:** Local: the contract-drift and ledger-column tests, the worker row-builder test and the Console type check through the project test selector. CI: the selected application and backend checks. Sign-off is required before the row starts.
- **Oracle:** The TypeScript and Python row contracts agree on the field set and the version stamp, a row written before the change still validates, and a worker row built for a labeled article carries that article's section and tags. It cannot settle whether labels are final when the row is built; read where the row builder receives its article before relying on it.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The writer is Work: the section and tags are decided in the worker's label step, and the same stage builds the row. Assemble decides no label; it carries them into the day payload and completes the census with nulls. This adds no read between Work and Assemble. | Fowler |
| 2 | The row family holds scalar cells, so tags are one cell of sorted, comma-joined slugs, null when the item was never labeled. | Fowler |
| 3 | The contract version stamp and changelog change in the same commit, and the reader treats a missing column as null. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A new ledger of label decisions | A second writer and family for an item-grain fact the row already carries. | A contract, a writer, a registry entry and a reader; price after Row 9 if tags cannot be one cell. | Fowler |
| 2 | Write the labels from Assemble | Assemble would have to read the labels Work decided, which is the coupling other plans are removing. | A read of Work output from Assemble; measure by listing the new import. | Fowler |
| 3 | Keep reading the published day payload at build time | Build-time read, published basis and the slow render. | See Row 6. | Fowler |

## 11. Row 10 - Draw Sections and Tags through the query door

- **Scope:** Sections and Tags draw from the new item-health columns on the same declared read as the other classification charts, with the top section and tag counts read from route config (tags: 6 by default).
- **Files touched:** `frontend/src/lib/console/queries/voices.ts`, `packages/common-contracts/src/item-health-column-readers.ts`, `frontend/tests/panel-query-contracts.spec.ts`, `frontend/src/lib/console/voices/classification.ts`, `frontend/src/lib/console/voices/ClassificationPanel.svelte`, `config/console/voices.json`, `frontend/tests/console-voices-classification.spec.ts`, `docs/architecture/publishing/what-the-classification-tab-draws.md`.
- **Acceptance gates:** Local: the classification spec, the panel-query contract spec and the Console type check through the project test selector; browser smoke with a window that precedes the first written column. CI: the selected application checks.
- **Oracle:** A day before the first row that carries the columns draws as not recorded, not as unclassified, and a tag cell splits into the same tags that were written. It cannot settle how many tags a real day carries; count items with a non-empty tag cell per day in the ledger before sizing the Tags chart.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Unclassified is out of the stack and named in the legend row and the headline, as on every other chart. | Susan |
| 2 | Tags stay bar timelines on one scale, at the route's configured tag count. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Draw Tags before any day carries one | An empty chart teaches readers to stop looking. | An explicit empty state; already required. | Susan |

## 12. Row 11 - Move the article kind colours into the appearance config

- **Scope:** The five article kind colours, one set per theme, become a validated entry of the console style colours and generated tokens, replacing literals in the Classification panel.
- **Files touched:** `config/appearance.json`, `backend/idhazh/contracts/knobs/console_style.py`, `frontend/src/lib/console/console-style.ts`, `frontend/scripts/build-frame-css.mjs`, `frontend/src/styles/frame.generated.css`, `tests/fixtures/contracts/appearance-config/knobs-set-away-from-the-defaults.json`, `frontend/tests/appearance-config.spec.ts`, `frontend/src/lib/console/voices/classification-series.ts`, `frontend/src/lib/console/voices/ClassificationMixPanel.svelte`, `docs/concepts/config/appearance.md`.
- **Acceptance gates:** Local: the appearance-config spec, the appearance contract tests, regeneration of the frame CSS with no diff on a second run, and the Console type check through the project test selector. Review one representative view in both themes. CI: the selected application checks.
- **Oracle:** Changing a colour in the config changes the drawn bar with no source edit, and the generated CSS is reproducible. It cannot settle how the set reads for readers with colour-vision differences; each kind keeps its name beside the mark.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The chosen set is the blue, violet, teal, amber and magenta one, in a dark and a light value per kind. | Susan |
| 2 | The shape follows the existing five-colour chart entry: a validated tuple per theme with a distinct-colours check. | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Earth tones | Neighbouring kinds sit closer together. | Re-run the neighbour-distance table from the real token values. | Susan |
| 2 | Reuse the reader desk colours | Five desk colours repeat on one tab and neighbours sit close. | Same table. | Susan |

## 13. Row 12 - Reword the personal-sphere stance question

- **Scope:** The stance axis question for personal freedom is reworded in the taxonomy; the question is rendered in the classification prompt and is the chart heading.
- **Files touched:** `config/taxonomy.json`.
- **Acceptance gates:** Local: the taxonomy contract tests through the project test selector. Before merge: the eval named in the oracle, run by its owner on the project's model path, because the change reaches the prompt. CI: the selected backend and application checks.
- **Oracle:** A paired re-label of the same sampled articles under the old and the new wording, with the run-to-run spread under one wording measured first, shows the stance cells and the gate-open rate move by no more than that spread. Andre sets the sample and the tolerance before the row runs. It cannot settle drift on articles outside the sample.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The question text changes and the taxonomy version stamp does not: earlier wording edits changed no stamp, and the stamp moves with a shape change. | Fowler |
| 2 | The heading stays equal to the prompt question. | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Change the display name only | The heading would no longer be what the model is asked for this axis. | One axis whose heading and prompt differ; measure by diffing the two strings. | Andre |

## 14. Row 13 - Close the design options strip

- **Scope:** Collapsed: the Classification tab ships without the strip of open design choices, and the key under each chart names the unclassified share. Another indication would be a new row.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Marks above the bars (dot, diamond, strip) were rejected and removed. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Run squares per classifier in one panel | Flags breaks, not the level; a separate panel to read. | One more panel and its states. | Susan |

## 15. Row 14 - Draw the worst feeds as a feed by day matrix

- **Scope:** The most persistently failing feeds draw as a feed by day grid with the existing tile states, inside the feed failures panel in place of its ranked list; the article-fetch comparison keeps its declared query and view.
- **Files touched:** `frontend/src/lib/console/voices/FeedDayGrid.svelte` (new), `frontend/src/lib/console/voices/FeedsFailedPanel.svelte`, `frontend/src/lib/console/voices/FeedFailurePreview.svelte`, `frontend/src/lib/console/voices/feed-failure-preview.ts`, `frontend/src/lib/console/voices/failing-feed-counts.ts`, `frontend/src/routes/console/voices/+page.svelte`, `config/console/voices.json`, `frontend/tests/console-voices-feeds.spec.ts`, `frontend/tests/support/console-sources.ts`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`.
- **Acceptance gates:** Local: the feeds spec and the Console type check through the project test selector; browser smoke including the feed ledger absent. CI: the selected application checks.
- **Oracle:** A feed that failed on a day in the window has a filled tile on that day, a day it was not asked draws dashed, and the row order matches the feed-only preview. It cannot settle whether the grid reads better than the list.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The grid uses the existing tile states, so a filled, outlined or dashed tile means the same as in the failures panel. | Susan |
| 2 | The grid lives in the failures panel rather than a panel of its own; the ranked list stays in the disclosure for the remaining feeds and for a page without scripts. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Keep the ranked text list as the only view | It shows no change over days. | No code; measure by whether the list shows when a feed started failing. | Susan |

## 16. Row 15 - Draw the top voices per day on the Voices tab

- **Scope:** A panel on the Voices tab stacks each day's published articles by source for the window's largest sources (five by default), largest at the bottom, with no share lines.
- **Files touched:** `frontend/src/lib/console/queries/voices.ts`, `frontend/src/lib/console/voices/article-mix.ts` (new, the per-slot de-duplication shared with the Classification tab), `frontend/src/lib/console/voices/article-mix.svelte.ts` (new), `frontend/src/lib/console/voices/top-voices.ts` (new), `frontend/src/lib/console/voices/MixPanel.svelte` (renamed from `ClassificationPanel.svelte`), `frontend/src/routes/console/voices/+page.svelte`, `config/console/voices.json`, `frontend/tests/console-voices-classification.spec.ts`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`.
- **Acceptance gates:** Local: the classification spec, the panel-query contract spec and the Console type check through the project test selector; browser smoke including the ledger absent. CI: the selected application checks.
- **Oracle:** For a window of rows, the sources drawn are the ones with the most distinct articles, and each day's stack equals that day's distinct article count for them. It cannot settle whether five is the right number; the route config holds it.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Article counts, not shares: against every article of a day five sources would be a thin band on a 100% axis. | Susan |
| 2 | Sources are called voices on the page. | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A share line per source | Crossing lines hide which source is largest on a day. | One line mark per source; measure by re-drawing the same days both ways. | Susan |
