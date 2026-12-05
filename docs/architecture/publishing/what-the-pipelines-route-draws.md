# What the Pipelines route draws

**Last Updated**: 2026-12-05

Moved plots use the shared width observer and redraw in the CSS-pixel frame
their panel actually occupies. Private date axes retain missing days as null,
not zero, so a settings change on a day without a reading still has its place.
Private published-count panels keep their published-day window while native reads are pending.
Native reads start independently; request epochs prevent late windows replacing
the current one.
Partial reads qualify the affected reading up front: which dates are missing
or unconfirmed and whether any displayed data is provisional. The bottom
source disclosure lists the actual served dates, not the dates the route asked for.
The retained run-square cut wording is tested on that actual component with
independent capped and uncapped records; no item-ledger cut identities cross
the native page's private manifest boundary.
After the representative-test consolidation, native disk/private contracts run
in the logic group. Explicit Pipelines component, lifecycle, window, waiting,
request-dependency and populated plot cases run in the console group. Retained
compression and identity-list oracles mount the actual retained components,
not retired route UI. There is no restored cross-route panels/capture matrix.

The retained timing and histogram plots name their actual drawing elements for
the shared chart checks. Timeline rows name their actual bar frames.

`/console/` shows whether the runs worked and how they spent their time.
This page holds its native work and wait readings and its private run figures.
Chart drawing has its own page,
[how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md](how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md),
and the feed and source panels belong to Voices
([who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md)).

How any figure here is allowed to read is
[../../concepts/console-design.md](../../concepts/console-design.md). Which
surfaces follow the window control is
[which-console-surfaces-follow-the-window-and-which-say-why-not.md](which-console-surfaces-follow-the-window-and-which-say-why-not.md).

## Plan52: native readings and private published-day facts

The route has fourteen addressed panels, in this order: `at-a-glance`,
`run-health`, `site-cost-per-item`, `failure-mix`, `item-time-split`,
`stage-timings`, `write-cost`, `tail-trend`, `queue-wait`, `run-timeline`,
`slowest-articles`, `chart-drawing`, `visual-refusals`, `article-age`. Configuration comes from
`consoleKnobs()` and `routeConsole('pipelines')`, not from page data.

The browser uses the declared queries in `console/queries/pipelines.ts` and
`console/queries/queue-wait.ts` through the shared
[packed-to-live reader](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff).
Failure mix, failed rules, item time split, stage timings, newest-run timeline
and stated article ages follow the reach of `item-health`, which the digest
workers record. Writing cost reads the same article clocks but stops at the
common indexed end of item and evaluation records. It reads evaluation reach,
not evaluation rows, names an evaluation cutoff when it shortens the window,
and draws no cost when the evaluation end is unknown. The removed
extraction panel no longer asks `summary-quality-evals`. Neither route load nor the browser reads telemetry CSV,
`run-timeline`, `span-rollup` or a month inventory for these panels.
The per-run model percentiles, parked wait history and newest-run slowest
ranking use item-health alone, matching the timeline's evidence endpoint.
Hardware and dispatch-count records are not inputs to these article-only
questions and cannot backdate them.

`at-a-glance`, `run-health`, `site-cost-per-item` and `chart-drawing`
remain private BUILD_TIME readings of manifests,
published-chart counts and day metrics. They are not newly published datasets
and are not reconstructed from native queries. Their drawn window ends on
their own published dates, never on a native ledger's endpoint or a clock.
`ChartDrawing.svelte` keeps its count-and-share diagram or stepped list, target
cards and sparklines. The browser draws proposed and published type counts
by UTC day from the existing private per-day projections. The
[drawing owner](how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md)
defines the complete flow days and the separate coverage of each type series.

The private refusal view ends on its own newest recorded attempt date, keeping
internal missing days rather than padding to the published-count endpoint.
Its visible packed-attempt bounds qualify the chart.

**Article age at processing start** measures the source's feed-stated publication time
to the successful item's recorded work start, not to publication by this site.
The headline counts how many measured articles were older than one day.
Inferred, unusable and future source times stay excluded and appear under
**Age coverage**. Zero ages count in the headline and median but not in the
logarithmic drawing or its cumulative line.

Before native answers arrive their frames reserve space, without bars, dates or
numbers posing as readings. Failure-rule states are independent
of the other item sections. Retry re-asks only failed queries; successful returned
answers keep their own ranges. A retry keeps the original common endpoint when both required sources still
reach it. Refresh starts a new read at the same preset. The record notice uses
the ledger's actual first day, not the first plotted day. Lost days, set-aside
files, unknown cells, and recorded zero remain distinct.

The approved A1 contracts are wired: FailureList accepts identity-free failure rows
with stage radios, StageTimings retains the complete settings/checker rule, and
the writing-cost histogram uses the named summary-call token. The independent
reading-prompt and writing-reply histograms belong to Summaries.
The reason ranking makes no source, detail or distinct-article claim. Failure
percentages divide failed rows by recorded rows, since the declared slice carries
no article identity. Private payload shrinkage is a signed reading, not a zero
bar. No unavailable value is filled with zero to get a gate through.

Retained telemetry components keep independent real-input correctness cases
off-route; those fixtures do not restore compression, source rankings or item
details to Pipelines. Populated native panel gates use packed declared records
with explicit feed timestamps and measured clocks. The ordinary canary's
inferred article timestamp is not treated as a measured age. With scripts
disabled, native frames explicitly say the article record needs JavaScript;
private published-day marks remain in the document.

At a glance is an unboxed heading above two equal publication cards. Articles
comes first when there is room for only one card per row. Both cards print a
measured UTC date axis, using `dayTicks` and
the actual bar centers, configured density and label metrics. Tick space is
reserved below the unchanged bar area. Multi-day windows retain their real
endpoints; a one-day window has one centered date. The cards have no `in these
N days` or `in this one day` footnote. Totals and article/visual cohorts do not
change. A missing calendar day's readout says its record is absent; a recorded
zero remains zero. An entirely absent window shows no numeric count card.
Declared date plots name the exact calendar they drew, including null days, and
opted-in count cards name their own declined settings rule. The native cold-load
check keeps the four-hop ceiling on independent ledger/data/engine branches,
with real held responses and planted serial requests proving the distinction.

Native readout headings spell dates for readers and declare that their inputs
are fetched. Private strips remain prerendered. The
[digest payload estimate](console-site-size.md) names the paired rates and
recorded size; its signed size delta names the selected span. The route's
waiting and retry tests hold its declared native index.
A clipped native calendar is not widened with
invented pre-record days to satisfy a legacy telemetry oracle.

Private payload-size rates require the immediately preceding manifest and the
current manifest to both record a finite size; a missing size is not zero.

## Parked queue wait by run

`queue-wait` sits immediately before the newest-run timeline. Its
[native item-health query](../../../frontend/src/lib/console/queries/queue-wait.ts)
reads only run, article, source and shard identifiers and the parked-wait
clock over the selected UTC window, including eligible live records.
Each run with article records has a column in run sequence, even when several
share a date. The copper median (p50), dashed cobalt p95 and berry longest
wait all use one zero-based linear seconds scale. Their lines join adjacent
measured runs. On inspection, readings that coincide use concentric dots at
the same coordinate, not displaced values. The percentiles
interpolate over individual measured waits across workers, not shard summaries.

The readout shows measured and recorded article counts. Zero is measured; a run
with no valid wait has a column and coverage but breaks all three lines.
Select a column or use **Inspect run** to open the worker shards, ordered by their longest
recorded wait. Within each shard, articles appear longest wait first, with
unmeasured waits last. Articles without a recorded shard still count toward the
run and remain inspectable under **No worker shard recorded**. Inspection uses
the same returned rows. These are
[article waits inside a worker](run-timeline.md#coverage-and-inspection), not
continuous shard idle time or a verdict on model settings.

## Where a run's time went separates elapsed windows from item work

**Article timings by recorded shard** compares the newest run's recorded shard
windows by default, longest first. Its second view ranks cumulative item work
on its own zero-based scale.
[run-timeline.md](run-timeline.md) owns the endpoint arithmetic, coverage,
ordering and bounded article inspection.

The headlines distinguish the recorded item window, recorded costs and
processed attempts per minute. They do not claim measured concurrency or
continuous shard occupancy.

It follows the queue-wait history in **Where the time went**. The history
inspects any run in the selected window; the timeline always inspects the newest
recorded run and is not changed by a selection in the history.

**One panel, one source for both measurements.** Both folds use the same native
query and select the same newest run. Missing endpoints, costs and shard
identity retain their independent coverage.

**Detailed readings belong to article inspection.** Selecting a shard opens a
bounded article list with exact recorded clocks and known stage readings.
Complete-cohort stage averages and nested call details remain separate from
the elapsed drawing. The
[item command](../../concepts/telemetry.md#the-committed-traces-briefly)
still owns retained trace trees and finer sub-steps. Expired detail remains
unavailable.

The reader is
[../../../frontend/src/lib/console/pipelines/run-timeline.ts](../../../frontend/src/lib/console/pipelines/run-timeline.ts);
its native clock shape is [run-timeline.md](run-timeline.md) and every drawing rule is
[../../concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md](../../concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md).
[../../../frontend/tests/console-pipelines-native.spec.ts](../../../frontend/tests/console-pipelines-native.spec.ts)
checks recorded endpoints, independent axes, nested readings, incomplete clocks
and uncapped totals. The browser journey checks the actual interval geometry,
view switch and article disclosure.

**It is a snapshot, so the window control does not reach it.** A bar's position
is measured from its own run's start and a span cannot narrow one run, so the
panel names the run it drew. It asks the newest recorded day of item-health for
exactly its declared native clock columns. With that data absent, the view is
empty and the route still renders.

**Daily attempts per minute by shard** is an additional view below the
unchanged snapshot. It follows the selected item-health window. Each
run-attempt-shard with all planned items recorded, terminal outcomes and
valid endpoints contributes one rate: recorded attempts divided by minutes
from its first item start to its last item end. Failures count, publication
does not. The run's UTC day groups the rates. The lines show median and P90,
with the number of eligible shards and P10/P95 in the readout. The upper
percentiles describe faster workers, not delays. A day with no eligible
worker has a gap, not a zero.

**Pipelines depends on `$lib/charts/machine` for its `seconds` formatter.**

## The run-wide article ranking shares the timeline's article endpoint

`slowest-articles` follows the timeline and mounts only on Pipelines. It ranks
above-median article work across the newest recorded run, not the selected
shard's paged details. The timeline's shard inspection and the aggregated
writing-cost distribution do not answer that run-wide identity question.

Its item-health query clamps to the newest recorded article day, just like
the timeline. Lagging host or dispatch-count records do not select an older
run. The heading says `Longest article work in the latest recorded run`;
recorded item work is not an article's elapsed window. Each panel prints its
evidence dates. Retry retains each group's successful endpoint until the preset
changes.

The existing numeric `config/console/machine.json` knob
`slowest_articles_rows` still limits the ranking, preserving prior configuration
and its default. The median uses every finite, nonnegative `item_total_ms` in
that run, including articles without a shard ID, before filtering or capping. Only articles
strictly above it qualify, longest first. The list prints the run median,
displayed and qualifying counts, omitted rows and missing measurements.
Recorded item work determines rank, never timestamp elapsed time. The newest
run does not fall back when its clocks are missing; measured zero still counts.
A single measurement or no work above the median gets an explicit empty
comparison, not a claim that work was unmeasured.

Complete nonnegative fetch, extract, analyze, summarize and checking stages stack with a
positive recorded gap as `Other`. A row written before the analysis stage existed
has no clock for it, and that stage reads as zero rather than as a missing clock.
Missing stages or gap and negative overlap keep the whole recorded-work bar.
Parked wait and recorded elapsed appear beside the bar as separate context and
never affect its length or rank. Missing clocks are reported as not measured.

## Per-run slow-article percentiles keep their own window

`tail-trend`, headed `Model processing time by run`, sits after writing cost,
beside the other windowed timings.
It retains positive finite `summarize_ms` grouped by actual run, numeric run
ordering, and the configured measured-article floor. Its p50, p75, p90, p95
and p99 are linearly interpolated and rounded to whole milliseconds; the five
subplots share one seconds domain. A recorded run below the sample floor
breaks the traces; its timed count stays in the readout without a percentile.
Settings-change evidence stays visible.
Settings changes use dotted event lines without repeated on-plot labels;
percentile traces remain solid. The caption names the event lines and the
readout retains the recorded changes. A short method caption names linear
interpolation and separate run populations; a native disclosure distinguishes
model-call duration from the full processing window.
Unlike the ranking's newest-day snapshot, it asks the inclusive selected
preset and clamps its start to item-health's own first day. Its settings
markers retain the full selected preset ending at the same item-health
endpoint as the ranking and timeline.
The queried UTC bounds print inside the panel. Daily stage medians and the
whole-window writing-cost histogram remain separate measurements.
The component owns its card; its native state frame does not wrap it in a
second card. The fixed-reference daily speed comparison belongs to
[Hardware](console-machine.md#what-may-not-be-pooled).

## Run health is one panel: the day's articles, and every run under them

The publication cards compare articles and visuals published over the same days. `Run health`
follows it and compares the day's delivery with the runs that tried it. It
draws two figures on one day axis, and they answer one question between them -
did each day's runs deliver.

1. **The daily bars** group planned, published, and failed at every width, with
   counts on the left axis and the share published as a line on a right axis
   fixed at 0 to 100 percent. A day nothing was planned on is tinted. When the
   window cannot fit three one-pixel bars and a gap per day, only the plot
   scrolls. It opens on the newest day and both value axes stay visible.
2. **The run squares**: one square a run, stacked on the day it ran, run 1 at the
   bottom. A day's squares stand directly under that day's bars, 8 px
   (`--space-2`) below the chart's date row, with nothing between.

One heading and explanation introduce both figures. One readout sits under
both. Keyboard instructions and square scoring rules remain accessible on the
figures; a touch hint points to the standing reading.

- **The readout keys match the marks.** Planned is green, Published is clear
  blue, and Failed is red. Published shares the same role as the Articles
  published and Visuals published bars, with the same default blue as
  **What one more article costs** in both themes. The share line and its dots
  use a separate blue.
  The amber run square has its own fill, so adjusting its weight does not
  recolour other status marks. The counts and run outcomes still identify
  each reading in words.
- **Both figures take their x from one function.** `daySlots` in
  [../../../frontend/src/lib/charts/day-slots.ts](../../../frontend/src/lib/charts/day-slots.ts)
  turns the chart's drawn width, its number of days and its margins into one
  equal slot a day. The chart computes it once and hands that same object to the
  squares, so the squares cannot drift off the bars when a margin moves. Before
  the two figures shared a panel they were laid out by two calculations from two
  left edges, about 41 and 43 px a day apart, and reading down from a bar landed
  on the previous day's squares.
- **A square is 80 percent of its day's slot, and 3 to 14 px.** Those are the
  dense strip's own limits in
  [../../../frontend/src/lib/charts/run-history.ts](../../../frontend/src/lib/charts/run-history.ts):
  no smaller than a square a reader can still see, and no larger than the bar
  beside it, because a square larger than the bar reads as the more important of
  the two. Two squares of one day are a quarter of a square apart, and at least
  1 px.
- **One picked day.** Pointing at either figure, or stepping with Left and Right,
  picks one day on both: the chart draws its guide line, that day's squares take
  the selected tint, and the readout prints the day's counts and one row per run.
  Escape on either figure returns both to the newest day.
- **On a phone the squares keep their own strip.** Below 480 px of chart width,
  when the chart scrolls, or where a square would come out under 3 px - a window of about
  330 days at 1440 px - the squares draw the scrolling strip instead: 16 px
  squares, a date row of their own, and a view that opens on the newest day. A
  tap or an arrow key on either figure brings the same day into view on the
  other, moving only as far as needed. A hover, or the start of a touch, never scrolls it; without that
  guard every page scroll that started on the chart would drag the strip with it.
- **A run row says what the run did, in counts.** `Run 1` reads `8 of 8
  succeeded`. A red run adds `under 70%`, a run that tried nothing reads `nothing
  new to try`, and a run that crashed reads `the run failed`. The words `ran
  clean` and `worth a look` are gone from this panel: they named a colour rather
  than a fact, and the colour is already the swatch beside the row. There is no
  second, coarse run-verdict grouping above the route. A square's own label carries
  the whole run - `Run 3 on 20 Aug 2026: 0 of 5 succeeded, under 70%, 5 failed,
  the run failed`.
- **Each figure keeps its own empty state, and the panel never disappears.** A
  window nothing was planned in says so where the chart would be; a window with no
  run says so where the squares would be, in a different sentence from the one an
  empty record gets. Picking a day on the figure that has data still works.
- **The panel states its span in its own accessible label**, `Run health, over N
  days`. A sighted reader has the
  window control at the top of the route and the chart's date row.
- **The squares read left to right in time**, like every other time series on
  the console. Right to left makes the newest day's position depend on how much
  history exists.
- **A scheduled run that wrote no manifest draws no square.** An empty square
  claims evidence the payload does not carry; missed runs need a persisted
  schedule or attempt contract before they can be drawn.
- **The phone strip is a native scroll region** - it pans with the arrow keys,
  costs no bytes and needs no focus management of its own. It opens on the newest
  day once and never re-centres itself after that: the operator scrolled there on
  purpose, and a view that snaps back cannot be read.
- **No date under every column.** Under the chart the squares have no date row at
  all - the chart's date row is directly above them. The phone strip prints a
  sparse one: at 16px a track and 10px a label the dates overlap from about the
  fourth day, and an axis that cannot be read is decoration.
- **One threshold decides the red square, and CI owns it.** CI already reads a
  success floor to decide whether to open an issue. Two numbers answering one
  question drift, and then a red square and an open issue disagree.
- **A skipped item is not counted against a run's health.** An already-published
  article is skipped by design, and counting it would paint a healthy day amber
  for doing its job.

The figures are
[../../../frontend/src/lib/components/RunYield.svelte](../../../frontend/src/lib/components/RunYield.svelte)
and
[../../../frontend/src/lib/components/RunSquares.svelte](../../../frontend/src/lib/components/RunSquares.svelte);
the panel that joins them and prints the readout is
[../../../frontend/src/routes/console/RunHealthPanel.svelte](../../../frontend/src/routes/console/RunHealthPanel.svelte),
and what one run's square says is
[../../../frontend/src/lib/console/run-square.ts](../../../frontend/src/lib/console/run-square.ts).
[../../../frontend/tests/console-run-health.spec.ts](../../../frontend/tests/console-run-health.spec.ts)
checks manifest facts, square labels and the shared day-slot geometry.

## What is failing, by stage

One native panel draws failed-row counts as a daily stack and prints their share
of all recorded rows. It is not a failure-rate-against-volume chart.
[FailureMix.svelte](../../../frontend/src/lib/console/pipelines/FailureMix.svelte)
uses [nativeFailureMix](../../../frontend/src/lib/console/pipelines/failure-mix.ts)
over the declared item-health cells.

- **The divisor is all recorded rows in the returned window.** The numerator is
  rows whose outcome is `failed`. The query carries no article identity, so
  neither figure counts distinct articles. It infers no reached-stage population
  and applies no attempt floor to this share.
- **The stack keeps the returned calendar.** A recorded day with no failed row is
  a real zero. A day with no recorded row is unknown and stays null, not zero.
  The native rows do not establish whether anything was planned on that day.
  A clean recorded window says that no recorded row failed; an empty one supplies
  no failure divisor. Waiting and failed reads retain their reserved states.
- **Every failed stage is conserved.** Fetch, extract and summarize have named
  bands. Failed rows at any other stage form `Other stages`; they are not dropped
  to make the three named bands add up. Fetch uses lagoon and Extract citrus
  in this panel only; Summarize keeps berry.
- **Failure reasons are separate, identity-free readings.** The stage picker
  ranks that stage's failed rows once each: named rule first, otherwise error
  code, otherwise `Reason not recorded`. The cap retains a tail count. The
  selected stage uses the stack's own fill and a check in the single-select
  control. Keyboard arrows and taps change only the reasons.
  The reasons sit beside the chart when both fit and below it otherwise. The
  mix and reasons keep independent loading, failure and returned-window states.
- **No stage glyph beside the stage name.** The icon set is one generated module
  that reaches every route, so three stage marks would move six reader routes
  that cannot show this section at all. An icon that needs a caption is a label
  wearing a costume, and the stage name is already in the cell.
- **No `run.success_floor_pct` reference line.** That floor is a published rate
  over attempted items and a stage panel is a different denominator. A wrong
  reference line is worse than none.

## Where an item's time went

[ItemTimeSplit.svelte](../../../frontend/src/lib/console/pipelines/ItemTimeSplit.svelte)
draws daily means on one seconds scale from
[nativeTimeSplit](../../../frontend/src/lib/console/pipelines/item-time-split.ts).
Only complete, reconciling work clocks enter the stage stack. Fetch, extract,
analyze, summarize and checking plus the signed stage gap must equal recorded
item work, not the time from start to finish. Older records from before Analyze
use zero for that stage.

The stack and overlap deduction reconcile to the **Work** crossbar. Copper
**Parked wait** and blue **Recorded elapsed** are separate measured lines.
Both use the same seconds scale as the stack and break
independently when their measurements are missing, using the
[article clock definitions](run-timeline.md#coverage-and-inspection). The two
companion means each use their own measured articles, including rows without
complete stage clocks. The readout shows coverage for each. Do not add or
subtract these means: they can describe different articles.

Summarize is counted once. Label, summary and visual-plan clocks are part of
that stage. The historical Label detail appears only when the recorded kind
identifies that call. A separately timed visual plan uses its own clock;
estimated and unknown attribution stay separate from measured planning.
`Clock exclusions and calls` keeps the daily used, missing, invalid,
inconsistent and overlapping counts. Each call keeps its timed count and has
no mean unless every clock in the cohort records it.

Positive gaps supply unattributed duration; negative gaps supply the adjacent
overlap deduction, not a negative stage band. They are averaged separately so
cancellation cannot hide overlap. Missing durations are not zero. A day with no
complete work clocks retains its column and can still show either companion.
With no measured clocks the panel says so; it makes no claim about planned work.
Before the query settles it holds its reserved state.

## Time per item, by stage

Stage timing medians read from the item-health ledger, not from the eval
ledger. The item-health ledger has one row per planned item, so it
can answer "is it getting slower" even when the scorer did not run; the eval
ledger owns faithfulness and scorer time for the scored subset, and never carried
these columns.

**The chart draws three stages, and `score_ms` is not one of them.** Every line
on it is something an item waits on - and the scorer reads a summary the model
has already finished, so nothing waits on it. A fourth line there would read as a
fourth constraint on the run. It is on the Summaries route instead, under `What
one summary cost`, beside the cost of writing the summary it checks. An empty
cell is one fewer item timed, never a zero. A zero is a reading: the stage
finished inside the clock's own resolution, so it counts as timed and draws as
an open dot on the baseline.

The axis, the three marks a missing number can take and the model-change rule
are [console-charts.md](console-charts.md)'s, so timing and throughput callers
draw them the same way.

**The Pipelines panels read native records through declared queries.** The
ledger door selects raw or compact files for the requested window. There is no
public telemetry or run-timeline mirror and no build-time timeline reader
([telemetry-series.md](telemetry-series.md),
[console-payloads.md](console-payloads.md)).

## What one summary cost keeps its whole-summary clock

`write-cost` sits after stage timings. It reads positive `summarize_ms`
measurements, not the independent prefill/decode clocks now on Summaries. The
heatmap groups them by actual UTC item completion and post-cap source words.
It derives the word cuts once from the selected window's timed article lengths
at their quartiles, merging coincident cuts. All dates share those cuts.
The exact daily P90 and count remain in the readout. Colour and signed change
compare the day with the median of adequately sampled daily P90s in that same
band and window, not with an absolute limit or a longer article. At least two
qualifying days are required for colour. Thin and incomplete days keep their
seconds without a performance colour. Colour reaches full strength at the P90
of recorded change magnitudes so an outlier cannot mute the other readings;
the exact differences are not clipped. Blank means no reading. Settings changes
retain their date in the readout; this comparison does not isolate their effect.

**Distribution in this window** retains the original filed-day histogram,
cumulative share, median/P95 and untimed count through `TimeCost.svelte`. It
does not include the leading filed day fetched for the heatmap's midnight
crossings. **Time per item by stage** and **Model processing time by run** are
unchanged comparisons.

The query group keeps the older available endpoint of item-health and
summary-quality-evals. Its selected window clamps only to item-health's first
day and prints its own UTC bounds. It does not backshift the other Pipelines
panels, use the private published-day window or pick newer item rows. The
[distribution drawing rules](../../concepts/console-design/what-the-quality-and-source-panels-draw.md#a-distribution-answers-what-a-median-refuses-to)
remain unchanged.

## Visual refusal lines read the unpublished attempt record at build time

`visual-refusals` counts the rows in
`visual-design-attempts` (one row per settled visual attempt). That record is
not published to the Data explorer, so the browser cannot ask for it. The route
load reads it through `visualAttemptRows` over the widest window, groups the
rows into small per-day counts, and the page filters those counts to the
selected window. The view uses only the date and first refusal columns; the
shared reader retains its day/run ordering columns. A backend test holds the
view's column list to `VisualAttemptRow`. No ledger, column or producer is added.

`visual-refusals` shows each recorded first validator refusal
(`rejection_reason`) as a daily line, including requests that were later written.
It does not count all reasons for omitting a visual or treat a recorded refusal
as a failed article. Every reason recorded inside the selected window gets its
own named line. All lines share the selected UTC calendar and one count scale;
no reason is capped, combined or selected by frequency. Shared `DateSeries`
geometry preserves singleton dots, null gaps and exact pointer, tap and keyboard
readouts, including the day's recorded attempt count.

A complete day with recorded attempts and no occurrence of that reason measures
zero. A date with no attempt row, a lost date, an unreadable period or a date
outside packed coverage does not supply a zero. Positive surviving counts remain
visible on partial dates, with the readout naming the incomplete record.
Missing dates break the line. When no reason fired, complete recorded days
can still draw the zero failed-check line. If only incomplete attempt counts
are available, the panel states that no complete check count is available and
prints those known attempts rather than drawing zeros.

The refusal view keeps the attempt reader's missing-day and set-aside-file
notes beside the counts. A packed record that starts late or stops before the
selected UTC window states its coverage and marks the view incomplete. Notes
follow the selected window. The line adapter reads the
typed `RecordRead` coverage and loss metadata, never its explanatory prose.
No new measurement, ledger field, producer, keep
rate, repetition measure or single-type-day alarm is added.

This view stays in the existing private record section because it uses the
same bounded reader and its evidence rules, not another delivery path.

## Design rationale

### Queue history keeps runs separate

A daily mean would hide which run and article produced an outlier. The median
shows a typical recorded wait, the 95th percentile shows the long waits short
of the maximum, and the maximum preserves the individual that waited longest.
Shard and article detail lives under selection rather than multiplying the
columns. Waits can overlap across articles, so they are not added into a
worker's elapsed time or its work total.

### Selected visual diagnostics are removed, not hidden

`pipeline-funnel`, `downgrade-funnel`, `extraction` and `visual-written-types`
have no roster entries, mounts, local reducers or queries. Their removal gives up stage-by-class
attrition, draft outcomes and replacement depth, and the extraction class,
flag and yield diagnostic, plus the visible comparison of planned and successfully
written visual types. Written means a file was created, not that it was published
or kept by a person. The retained visual overview does not replace those
questions. There is no hidden comparison or relocated panel. Producer records
and persisted contracts remain unchanged; unread item extraction cells and the
intentionally undrawn evaluator flag say so in their existing ownership declarations.

Daily refusal lines retain a different question: the first failed plan check,
even on an attempt later written. Separate named lines keep every recorded
reason comparable without an arbitrary series limit or a crowded colour key.
They replace the long per-day list, not the evidence it carried.

### The per-day chart and the run squares became one panel (2026-09-27)

They were two panels - `Items published against items planned` under the glance
cards, and `Run health` below it - answering one question, and they could
disagree with nothing on the page saying why. On 3 September the chart read 86
percent published, an ordinary day, while one of that day's five runs was red.
On 22 September it read 66 percent while all four runs were amber. Over 30 days
the squares were 124 runs: none green, 115 amber, 9 red. And the two figures'
columns did not line up, so reading down from a bar landed on the previous day.
Jony, Susan and Reader converged on one panel, chart first and squares under it,
on one geometry.

| Option | What the reader loses |
| --- | --- |
| Keep the two panels as shipped | Two panels answer one question and disagree with nothing saying why. |
| **One panel, chart first, squares under it** (chosen) | The chart's own note, and the verdict words beside each run; the caption and the counts carry both. |
| The chart replaces the squares | Which run failed. |
| The squares replace the chart | Delivered against planned, per day. |

Three smaller rulings came with it. The panel's span moved into its own
accessible label because it has no note to carry it (Jony, Susan, Reader). A
sparse window's coverage sentence closes the chart's caption, above the tint it
explains (Jony, Reader). And
the 8 px under the chart is measured from the chart's own edge - the date row is
the bottom of the drawing - so about 15 px of air sits between the date text and
the tallest stack (Jony, Susan).

## See also

- [console.md](console.md) - which panel is on which route, and which question it answers.
- [how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md](how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md) - the rest of Pipelines.
- [which-console-surfaces-follow-the-window-and-which-say-why-not.md](which-console-surfaces-follow-the-window-and-which-say-why-not.md) - the control these panels answer to.
- [../../concepts/console-design.md](../../concepts/console-design.md) - how a console figure is allowed to read.
- [run-timeline.md](run-timeline.md) - the ledger the run panel draws.
- [telemetry-series.md](telemetry-series.md) - the published projection and the grain of every figure.
- [console-payloads.md](console-payloads.md) - what the console fetches, and what it may never be served.
