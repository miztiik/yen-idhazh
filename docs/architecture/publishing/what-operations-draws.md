# What Operations draws

**Last Updated**: 2026-12-13

Operations shows Pages publication runs, Live telemetry snapshot runs, corpus harvest receipts, reported
Council work, Gardener task reports, and retained pack writes under one UTC interval without
combining them into a single workflow health score. The top Console preset sets
one UTC interval, anchored on the mounted UTC clock. No panel moves that
interval when its evidence ends earlier. Inspecting a mark does not change the
interval or fetch raw data.

## Pages publication and Live telemetry

Both delivery panels use the `statusBlocks` chart type (`StatusBlocks.svelte`),
packing every visible UTC day into equal sub-columns so vertical height compares
daily run volume honestly inside a compact plot across all window presets and
narrow viewports. Both read compacted history from staged `state/compact/` plus
recent archive packs and provisional live days through the shared
[packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff).

- **Pages publication (`pages-publication`)** reads `pages-publications` and
  draws every recorded workflow run (deployed, gate-skipped `publish=false`,
  cancelled, and stage failures) as a discrete square box: solid green for
  deployed, hollow outline for skipped, amber vertical stripe for cancelled, and
  rose diagonal stripe for failures. Selecting a day lists each run's UTC clock,
  outcome, gate reason, and trigger.
- **Live telemetry (`live-telemetry`)** reads `live-telemetry-runs` (ledger
  counts and fault totals only; no byte or file-size series). It uses the same
  marks as Pages publication: solid green for packed, neutral hollow for
  unchanged, amber vertical stripes for partial failures, and rose diagonal
  stripes for failed runs. A cancelled Live telemetry run stays in its failed
  bucket; it does not take the Pages cancellation mark. The headline, run
  details and readout still give ledger counts.

## Design rationale

Both panels mark how each run ended. Sharing the outcome colours and patterns
lets operators scan both without relearning the key. Packing more ledgers does
not make a run more successful, so count stays in the reading rather than the
paint.

## Corpus harvester

The configured `corpus-harvester` panel reads named scalar columns from
`harvest-corpus-runs` through the same bounded staged, bridged and live query
door. The harvest publication process produces these receipts; their native
contract is `backend/idhazh/contracts/harvest_corpus_run.py`. Preparing an
update or publishing a digest is not evidence that the corpus changed.

The panel draws three synchronized UTC bands over the selected window, with a
neutral `StoneGroove` (`SlidingGroove.svelte`) `By run` / `By day` grain toggle
sitting inline beside the `Corpus harvester (i)` heading even on `390px` phones
(using a `2px` per-bar slot floor on `<= 14D` spans so `1D`, `7D`, and `14D`
remain interactive on phones while auto-collapsing to daily totals at `>= 30D`
or under extreme crowding, with the daily-totals qualification carried on the
panel subtitle) and an inline help popover reading configured capacity and
monthly refresh bounds from `config/corpus-harvester/harvest-corpus.json`.
During initial load before any receipt arrives, the panel sets `loading` on
`Panel.svelte` (`HorizonBeam`) and renders `<Reserved>` rather than flashing
empty Band 1-3 shells showing `Unknown / Unknown`:

- **Band 1 (Run cadence):** Shows the latest recorded outcome, its original UTC
  observation time, the next scheduled UTC slot parsed from
  `.github/workflows/digest.yml`, window totals, and discrete daily outcome
  blocks sharing the Operations block vocabulary (solid green for applied,
  hollow outline for no-change or capped runs, amber vertical stripe for
  `corpus_changed`, rose diagonal stripe for failed runs, and hatched baseline
  marks for unavailable days).
- **Band 2 (Storage and monthly replacement):** Places two paired time-series
  bar charts side by side on wide viewports (stacking below 1024 px).
  The left card draws verified `rows_after` against the recorded capacity
  ceiling, splitting held rows from newly admitted rows and retaining the
  latest confirmed observation time. The right card draws cumulative
  `month_replaced_after` against the mounted UTC month's replacement goal,
  coloring each bar along the unchanged six-stop thermal ramp (cold blue at 0%
  to hot red at 100% of   the monthly goal) with active-run evictions highlighted at the top and a
  matching thermal progress meter beneath it (`10px` recessed pill track with a
  floating `20px` crisp matte light-stone circular knob and `7px` inner dimple
  carrying full ARIA `meter` semantics, intentionally decoupled from the dark
  graphite `StoneGroove` thumb so it stays high-contrast over colored thermal
  fills). While vacancies remain, the
  card explicitly labels the filling phase rather than presenting zero
  evictions as a fault. An earlier month's progress stays labelled with that
  month while the current month remains unknown until a receipt confirms it.
- **Band 3 (Intake yield and rejections):** Normalizes each run's (or day's)
  assessed files (`observed_items`) to 100% stacked columns with rounded tops
  across Admitted, Already held / capped, Quality rejected, Extract failed,
  Fetch failed, and optional Invalid files (omitted from the key whenever zero
  across the window). Already held / capped includes clean articles passed
  over by [corpus selection](../../reference/harvest-corpus-api.md#input-and-eligibility).
  Unread or zero-input attempts draw a dashed baseline mark
  rather than a fake 0% or 100% bar.

The switch does not change the ledger query. The browser uses the shared
`projectRunDaySeries` utility to group the same receipts on the UTC calendar.
Each panel supplies its own daily summary rules, such as summing new admissions
but keeping the last verified storage count. The cadence band keeps one block
per run in either mode.

Hovering, clicking, or stepping with the keyboard moves one synchronized green
selection band (`--console-selected`) and vertical guide across all four charts
together, updating each band's standing readout, the thermal meter, and the
console's single hover tooltip. Every band's readout uses **`SteadySlot`** (a
dedicated fixed-height pin/heading row holding `PinChip` plus
`lockReadoutHeight` on the readout line) so pinning or stepping produces zero
vertical layout shift on Band 2 and below. Null remains unknown; a verified zero remains
zero. An absent ledger is no receipt, not an empty corpus. Partial coverage or
a failed refresh preserves dated confirmed readings within the bounded read and
explicitly states they are not current totals. Retry remains part of the
route's shared retry.

## Horizontal tabs, route readiness, and active-tab-only reads

Operations groups its five configured panels into four horizontal underline tabs
(`RouteTabs.svelte`, rendered as clean full-path links with `15px` icons under
`/console/operations/[[tab]]/`, backed by static fallback entry documents for
each tab so direct loads and reloads return HTTP `200` on GitHub Pages):

- `/console/operations/publication/` (**Pages & Live**, default for `/console/operations/`, icon `zap`): `pages-publication` and `live-telemetry`.
- `/console/operations/corpus/` (**Corpus**, icon `layers`): `corpus-harvester`.
- `/console/operations/council/` (**Council**, icon `council`): `council-runs`.
- `/console/operations/gardener/` (**Gardener**, icon `gardener-compact`): `gardener-activity`.

Direct links such as `/console/operations/gardener/` open straight on that tab,
legacy `?tab=<id>` bookmarks redirect cleanly to the corresponding full path,
browser Back/Forward moves cleanly between visited tabs, and the text-only
sticky top bar reports the active tab label beside `Operations` on wide screens.
**Only the active tab mounts and executes reads** (`operation-reads.svelte.ts`):
for example, Gardener's compact pack footer checks run only when the Gardener
tab is active, and switching back to an already-loaded tab at the same or
narrower window reuses settled in-memory readings without re-fetching.

Operations reserves the headings and chart space before its UTC clock is ready.
It uses the [shared chart loading status](../../concepts/console-design/how-a-console-chart-gets-its-data.md#6-a-panel-degrades-it-never-white-screens)
as the active tab's report reads and pack checks settle. On Gardener, an empty
yearly check does not end the wait for daily packs or task reports; a verified
receipt or readable report can appear while the other parts are still pending.
`GardenerActivity.svelte` passes `loading={pending || waiting.parts.length > 0}`
to `Panel.svelte` so the panel's single `3px` top-edge `HorizonBeam` runs
continuously from initial wait through all remaining `daily`/`monthly`/`yearly`
pack checks with zero flash or reset, while a fixed-height `SteadySlot`
(`1.5rem`, `0px` shift on clear) reports remaining progress beside the calendar
without drawing a no-write mark. Retry asks only for the active tab's failed
parts. Changing the visible
window to a narrower preset reuses the already-loaded bounded reads without
issuing new fetches. Initial report and daily pack reads scope to the active UTC
window (from the first indexed coverage or the selected window bound, whichever
is later), and widen lazily when the reader selects a longer preset, reusing
cached daily files and pack footers already held in memory. The panels draw only
recorded execution days within the selected UTC window. **Data sources** follows
the panels and names the active tab's served staged, bridged and provisional
dates and any Council or Gardener report gaps. These are source dates, not the
dates of the chart marks: Council files by digest date; Gardener, Pages
publication, and Live telemetry file by UTC execution day.

## LLM Council and reports by judge

The Council collector files the steps in `council-run-records`. The browser asks
for their named columns over the active UTC window (plus the preceding filed
digest day), widening lazily when a longer preset is selected, including the
uncompacted live tail. An older digest can be judged later. This bounded read
is not a full census of backfills.

LLM Council follows Pages publication and Live telemetry on Operations. Its
three-person glyph identifies the Council, not a run outcome. Its rows are
Prepare work, Judge parts and Combine results; each reported step belongs to
its own UTC start day. A reported failure takes the red square; otherwise a
deadline stop takes the amber triangle. All three steps use the same completion green in the timeline,
key and day reading. The rows name the steps; separate panels name the judges.
Inspection names all outcomes returned for the cell. An outline is explicit
no work without another activity report. A dash means no report was returned,
not a missed, cancelled or unscheduled run. Partial reads qualify silence.
A readable empty window differs from an unavailable read. Narrow plots
retain the timeline and one day control.

Separate, always-visible judge panels follow the timeline. Their parts and
combine charts group work by the first recorded step of each digest and
reported attempt. They retain completed, failed and deadline-stopped parts,
explicit no-work, missing parts, and combine outcomes without linking to
attempts or workflows. A part cannot satisfy another judge, digest or retry.
The judge panel also uses green for an explicitly completed part or combine.
Green names reported completion, not workflow success or site publication:
the producer records individual steps, not the invocation's final state.

## Gardener's write calendar

Gardener's compaction tasks write the retained files and their indexes. The
calendar uses the UTC write time recorded inside each verified pack, not the
period it covers or when it was pushed. Packs written by an operator carry
the label "Manual compaction", not a workflow outcome. The receipt gives rows
and bytes from the index and the input count when recorded. Month and year
rows show milestones, not daily obligations. The latest monthly milestone is
the latest verified within the selected window.

The [static query door](how-the-query-door-answers-a-panel.md#what-the-site-holds-for-the-door)
reads consented indexes and prices the named file reads before opening them.
It checks monthly and yearly evidence first and may shorten the daily read to
fit the existing file and byte limits. A ledger with all three indexes absent
has no packed history visible. A recognized planner pack without a write
clock leaves otherwise unmarked days blank with a neutral readout, and is
counted as "Write date not recorded". A partially missing index set, a failed
read, or invalid write metadata remains a warning alongside any verified
writes. Retry is for failed reads and keeps verified marks visible.
A patterned day means evidence is incomplete; an outlined day means no write
was found in the packs checked. Neither says the workflow did not run.
Current indexes and footers cannot reconstruct packs removed by folding,
replacement or expiry.

The `gardener` ledger supplies task stops and recovery notes on their reported
UTC work-end day, including before compaction. These reports never supply a
pack-write mark; only a verified staged footer can do that. A separate blue
Task reports lane marks any UTC day with a filed task row, including preview
work. It proves that report arrived, not that every task succeeded, and remains
independent of the daily pack-read limit. The exception marks are discrete: a
plum diamond marks Recovery, a hollow neutral circle marks
Limit reached, an amber triangle marks Deferred, and a red square marks an
explicit failure. The circled information control beside each task row opens its definition:
Recovery is an exception the task recorded or handled without stopping, not
proof of repair; Limit reached leaves work to do; Deferred means a prerequisite
blocked work, not that it failed. See [the task report](idhazh-gardener.md).
The selected day's reading counts each outcome and groups recorded reasons by
task. A write and a deferral can be true on the same day. Pack unreadable means a needed pack
could not be found or read, so that task deferred its work. It does not mean
the job failed. Cleanup is a detail of inspected task
reports: preview counts are not removals, and numbers for compaction input
replacement are not retention deletion totals.

## See also

- [Harvest corpus API](../../reference/harvest-corpus-api.md) - how corpus runs select articles and report outcomes.
- [Console charts](../../concepts/console-design/how-a-console-chart-gets-its-data.md) - how panels read and display available data.
