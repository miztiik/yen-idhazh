# What Operations draws

**Last Updated**: 2027-01-02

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
door. The harvest publication process produces these receipts; their
contract is `corpusReceiptContract` in
`packages/common-contracts/src/schemas/harvest-corpus-run-row.schema.ts`. Preparing an
update or publishing a digest is not evidence that the corpus changed.

The panel leads with one UTC day's four headline figures, then draws three bands
over the selected window. The neutral `StoneGroove` (`SlidingGroove.svelte`)
`By run` / `By day` grain toggle, Query and Refresh sit on the title line; on
`390px` phones the toggle takes the next line. `By day` is the default. On
`<= 14D` spans a run's bar may thin to half a pixel, and bars never leave their
own UTC day, so `1D`, `7D`, and `14D` keep `By run` on phones however busy the
harvester is (short of about thirty runs a day on a 360px screen). The toggle
falls back to daily totals at `>= 30D` or beyond that crowding; the panel
subtitle appears only then. An inline help popover gives the configured capacity
and residence target from `config/corpus-harvester/harvest-corpus.json`, the
removal rule, the next scheduled slot parsed from
`.github/workflows/digest.yml`, and that times are UTC.
During initial load before any receipt arrives, the panel sets `loading` on
`Panel.svelte` (`HorizonBeam`) and renders `<Reserved>` rather than flashing
empty bands showing `Unknown / Unknown`:

- **Headline:** the pinned or hovered day, otherwise the newest with receipts,
  beside the day before it; while today still runs, the day before counts only
  up to the same UTC time. Four figures with their change badges and nothing
  drawn under them; each title has a dotted underline and opens a one-line
  explanation:
  - **Total corpus:** stored articles against the recorded capacity.
  - **Article Intake:** articles added by runs whose update completed.
  - **Removed:** articles that left the corpus.
  - **Quality rejected:** new articles the quality checks turned away.

  Rises in total and intake read as good and rises in rejects as bad; removals
  have no agreed direction and stay grey.
- **Run cadence:** the latest run's UTC time with its added count or outcome and
  fault, and how many of the window's runs updated the corpus. Below are
  discrete daily outcome blocks sharing the Operations block vocabulary (solid
  green for applied, hollow outline for no-change or capped runs, amber vertical
  stripe for `corpus_changed`, rose diagonal stripe for failed runs, and hatched
  baseline marks for unavailable days).
- **Article Intake:** one full-width chart, one bar per day or run, that answers
  whether every removed article made way for a new one. A line above it says so
  for the whole window. Each bar stacks, bottom to top:
  - **Replaced an old article:** additions that took a removed article's place.
  - **Filled free space:** additions beyond the removals.
  - **Removed, not replaced:** removals beyond the run's additions: exact
    copies, or old articles when
    [headroom](../harvest-corpus.md#selection-and-replacement) is above 0.

  A run whose update did not complete draws a dashed baseline mark. In `By run`
  the other runs of the selected day fade.
- **Article age:** one range candle per UTC day for the articles held after that
  day's last run: whiskers from youngest to oldest, a body from the 25th to the
  75th percentile and a line at the median, in days since each joined. A dashed
  line marks the residence target. Days without recorded ages stay empty. It is
  always by day and keeps its own selection.

All run bars in a window share one width, set by the busiest day.

The switch does not change the ledger query. The browser uses the shared
`projectRunDaySeries` utility to group the same receipts on the UTC calendar.
Each panel supplies its own daily summary rules, such as summing new admissions
but keeping the last verified storage count. The cadence band keeps one block
per run in either mode.

Hovering, clicking, or stepping with the keyboard on the cadence or intake chart
moves one synchronized green selection band (`--console-selected`) and vertical
guide across both together, updating the headline, each band's standing
readout, and the console's single hover tooltip. Every band's readout uses
**`SteadySlot`** (a dedicated
fixed-height pin/heading row holding `PinChip` plus `lockReadoutHeight` on the
readout line) so pinning or stepping produces zero vertical layout shift on
Band 2 and below. Null remains unknown; a verified zero remains zero. An absent
ledger is no receipt, not an empty corpus. Partial coverage or a failed refresh
preserves dated confirmed readings within the bounded read and explicitly states
they are not current totals. Retry remains part of the route's shared retry.

## Ledger storage and compaction coverage

The Gardener tab leads with the Gardener panel, then Ledger storage, then Top
ledgers, each full width. Sizes come from `stored_bytes`, which each compaction
and the `traces` and `digest-fragments` tasks record on their rows in the
`gardener` ledger
([the record](idhazh-gardener.md#the-record)), so sizes start on the first wake
that records them; coverage and ledger counts use rows already recorded. The
knobs are the `ledger_*` entries of `config/console/operations.json`, and growth
takes its colour from the `ledger_growth` polarity: growth is bad, shrinking is
good. The largest ledgers take the five segment colours in size order, and a
ledger keeps its colour in both ledger panels.

- **Ledger storage (`ledger-storage`):** one stack a day, in bytes or as a share
  of the day, over every ledger the Gardener compacts, plus `traces` and
  `digest-fragments`, sized as the files their window keeps. Test-run copies of
  ledgers share one row, test runs, which is not counted as a ledger.
  `day-metrics` and `topic-tree-view` have no recorded size. Only the
  `ledger_stack_series` largest ledgers are stacked; the key counts the rest as
  Other. Two headline figures, each with its change on the day before: the day's
  total (marked partial when a ledger that reported earlier is missing) and the
  share of it the stacked ledgers hold.
- **Top ledgers (`ledger-ranking`):** a pill for each of the top
  `ledger_top_shown` ledgers by percent growth over the window, or by size, with
  its size, growth and whether it is compacted, and one line per ledger over the
  window's days: percent change since its first reading, or size on a log axis,
  because sizes differ by orders of magnitude. A triangle
  marks a day whose growth is more than `ledger_deviation_sd` sample standard
  deviations above (up) or below (down) that ledger's average daily growth in the
  window, once it has `ledger_deviation_min_changes` days of growth. The growth
  ranking leaves out ledgers under `ledger_growth_min_bytes`. A button lists
  every ledger.

A day with no reading is a gap, never a zero. A ledger with no recorded size
does not appear in these panels.

### Compaction coverage

Two cards in the Gardener panel, each with a daily line: the share of all
registered ledgers that are compacted, and their number, counted from the day
each ledger family was onboarded. The share reads the newest packed day from
every ledger's compact indexes and the latest compaction row. A ledger is not
compacted when that day is older than `ledger_behind_after_days`, when its last
compaction failed or was deferred, or when its index cannot be read; one with
nothing packed yet counts as compacted. Ledgers kept as one file a day or as a
folder are never compacted, so they always count against the share; each says
whether its cleanup task (the task with the ledger's name) deletes old files,
only rehearses, or does not exist. Every ledger that is not compacted is listed
under the cards. With no packed day for any ledger the card says no compacted
data could be read, rather than showing a share.

## Horizontal tabs, route readiness, and active-tab-only reads

Operations groups its configured panels into five horizontal underline tabs
(`RouteTabs.svelte`, rendered as clean full-path links with `14px` icons under
`/console/operations/[[tab]]/`, backed by static fallback entry documents for
each tab so direct loads and reloads return HTTP `200` on GitHub Pages):

- `/console/operations/publication/` (**Pages & Live**, default for `/console/operations/`, icon `zap`): `pages-publication` and `live-telemetry`.
- `/console/operations/corpus/` (**Corpus**, icon `layers`): `corpus-harvester`.
- `/console/operations/council/` (**Council**, icon `council`): `council-runs`.
- `/console/operations/gardener/` (**Gardener**, icon `gardener-compact`): `gardener-activity`, `ledger-storage` and `ledger-ranking`.
- `/console/operations/thinkle/` (**Thinkle**, icon `lab`): `thinkle`.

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
as the active tab's report reads and coarse pack checks settle. On Gardener, an
empty yearly check does not end the wait for monthly packs or task reports; a
verified milestone or readable report can appear while the other parts are
still pending. `GardenerActivity.svelte` passes
`loading={pending || waiting.parts.length > 0}` to `Panel.svelte` so the panel's
single `3px` top-edge `HorizonBeam` runs continuously from initial wait through
remaining `monthly`/`yearly` pack checks with zero flash or reset, while inline
status text in `Panel.svelte`'s header `actions` slot reports remaining progress
beside `PinChip` without adding a blank status row under the title (`0px`
vertical shift when progress clears). Retry asks only for the active tab's failed parts.
Changing the visible window to a narrower preset reuses the already-loaded
bounded reads without issuing new fetches. Initial report reads scope to the
active UTC window (from the first indexed coverage or the selected window
bound, whichever is later) and widen lazily when the reader selects a longer
preset, reusing cached daily files already held in memory, while coarse
`monthly`/`yearly` milestone reads run once per session across the widest
preset and are reused across all window switches and live-telemetry refreshes. The panels draw only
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

## Gardener shard horizon, archive rollups, and fixed day receipt

The [Gardener workflow](idhazh-gardener.md#the-record) writes one ledger row per
reported task. The console groups those rows by run ID and attempt, on the UTC
day named in the run ID. A shard that finishes after midnight stays with its
attempt. A report from one attempt cannot satisfy another's shard slot, and a
workflow that writes no task records cannot be counted from this ledger.

The header puts the pin, loading status, Query and Refresh beside the title.
Refresh rereads the task ledger; archive footer checks remain independent.
The summary row (`GardenerActivity.svelte`) holds four cards, two to a row on
narrower screens:

1. **Compacted** and 2. **Ledgers** (`CompactionCoverage.svelte`): see
   [compaction coverage](#compaction-coverage).
3. **Daily runs:** Active tasks finished (`exhausted / live`) on the inspected
   UTC day and the share of readable days that were clean, where each reported
   attempt has all configured shard reports and every active task finished
   cleanly. Its line shows the share of tasks finished each day; a day with no
   run reads zero. Shard slots and day states show on the horizon below.
4. **Archive runs:** Date-only last written dates and covered periods for `Monthly` (single storage cylinder icon) and `Yearly` (double-stacked storage cylinder icon) coarse compaction packs, and for `Squash` (a swept bin with red lines) the day the [history squash](idhazh-gardener.md) last pushed, with its cadence. The squash date comes from the configured corpus's `squash-main-history.meta.json` when the site is built; the cadence comes from its Gardener declaration.

The UTC horizon (`GardenerHorizon.svelte`) draws one ordered shard matrix per
reported attempt, oldest to newest within the day. Busy days widen to hold
their matrices; the chart scrolls sideways without a visible scrollbar
rather than hiding attempts in long windows. Neutral counts sit under one
rule beneath the matrices. The rollup track below marks the days with a monthly
or yearly pack or a history squash, then comes the date axis. A squash day is
one the stamp names or the Gardener record files a squash row for.
Every shard cell, legend entry, hover tooltip row (`ChartTooltip.svelte`), and
receipt item shares one `12x12` vector mark vocabulary (`GardenerMark.svelte`) so
color never carries meaning alone:

- **Completed (`complete`):** Solid green square (`operation_written`) when the active task reports finished `exhausted`. An attempt needs all configured shard slots to report for its verdict to be complete.
- **Partial (`partial`):** Solid goldenrod square (`operation_partial`) on the daily verdict when no task failed, but at least one task deferred, hit its per-run cap, ran preview-only, or a shard did not report.
- **Task failed (`failed`):** `45deg` diagonal-striped bright-red square (`operation_failed`) when Gardener ran and one or more tasks stopped with `failed` (`raised` or `manual-action`).
- **Limit reached (`limit`):** Neutral grey outline square (`chart_axis`) with a centered blue dot (`operation_limit`) when a task paused at its per-run ceiling with work remaining.
- **Deferred (`deferred`):** Amber outline square (`operation_deferred`) with a centered solid amber upward triangle (inset clear of the frame) when an upstream prerequisite or unreadable pack blocked progress.
- **Recovery (`recovered`):** Plum outline square (`operation_recovered`) with a centered solid plum diamond (inset clear of the frame), drawn directly inside the recovering shard's matrix cell as well as the legend, tooltip, and receipt.
- **Monthly / Yearly rollups (`monthly`, `yearly`):** Single compact storage cylinder vs double-stacked storage cylinder (`operation_written`), verified from coarse Parquet footer metadata without daily per-ledger range reads.
- **Squash (`squash`):** A bin with three red lines beside it (`operation_failed`), for the day main's history was squashed.
- **No run (`no-run`, `missing`):** Hollow coral-red outline square (`operation_no_run`) for a missing shard or a covered UTC day with zero reported runs.
- **Awaiting data (`awaiting`, `outside`):** Hollow neutral grey outline square (`chart_axis`) for the current UTC day before its scheduled wake reports or dates before the ledger began.
- **Unavailable (`unavailable`):** `135deg` neutral grey hatched square when a needed index or Parquet file could not be read.

Hover a matrix to inspect that attempt, or a count to inspect the whole day.
Click or press Enter to pin; the chart's arrow keys reach older marks. The
receipt (`GardenerDayReceipt.svelte`) lists attempts in descending last-report
time and filters their task records by shard. It shows each task's recorded
runtime and work counts when available, including completed tasks. Stops and
recoveries come first, and dry runs distinguish projected removals and bytes
from actual work. The receipt keeps a fixed height for the layout; longer
lists scroll inside it instead of moving the content below.

## See also

- [Corpus architecture](../harvest-corpus.md) - why the harvester selects,
  rotates and publishes as it does.
- [Harvest corpus API](../../reference/harvest-corpus-api.md) - exact routes,
  controls and reported outcomes.
- [Console charts](../../concepts/console-design/how-a-console-chart-gets-its-data.md) - how panels read and display available data.
