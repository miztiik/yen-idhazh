# The mark shapes a panel may reach for

**Last Updated**: 2026-12-06

Chart types, the house style they draw with, five named mark shapes and
three panel-level controls. **Each view in a panel uses one chart type, and a mark
shape is drawn inside a type** - a range mark is a row of a ranked list, a tile
strip is what the `tileStrip` type lays out. Each shape is here because a reader
was doing arithmetic the drawing should have done for them, and each carries what
it cannot say - a shape reused where it does not fit is a shape a reader stops
trusting.

The rules these shapes obey are in
[the-rules-every-console-chart-obeys.md](the-rules-every-console-chart-obeys.md).
What a figure may say in words is [../console-design.md](../console-design.md).

| Shape | Use it for | It cannot say |
| --- | --- | --- |
| Range mark | one quantity's typical reading and its named upper reading | anything about the shape between the two ends |
| Two-named-ends mark | two different measurements of one thing | when inside the item either end fell |
| Span track | one reading against the window it sits in | when in the window each end fell |
| Tile strip | a reading that is quiet on most days | how big the reading was on the day it fired |
| Status blocks | many discrete runs per UTC day, stacked by status or count band | continuous trend magnitude or exact sub-minute overlap |
| Reserved box | a panel whose rows have not arrived | which of the four nothings it is holding - the page says that once, above |

## The chart types a panel is built from

**This table is the list a new type is added to.** A panel that needs a type the
table lacks asks Susan, and her ruling adds the row - its name, its question,
when it is wrong, who ruled and what draws it - before the type is built. That is
a design call, not an escalation. The code lives in `frontend/src/lib/charts/d3/`,
one module a type named exactly as below, and
[../../../frontend/tests/chart-vocabulary.spec.ts](../../../frontend/tests/chart-vocabulary.spec.ts)
holds this table and that directory in step both ways: a module nobody listed and
a listed type with no module both fail the build.

| # | Type | The question it answers | Wrong when | Ruled by | Drawn by |
| --- | --- | --- | --- | --- | --- |
| 1 | `rankedList` | which one is worst | the question is what is changing - that is `dateSeries` | Susan, 2026-09-26 | `frontend/src/lib/components/RankedList.svelte` |
| 2 | `dateSeries` | what is changing | the set is not ordered by time, so a trend would invite a cause nothing measured | Susan, 2026-09-26 | `DateSeries.svelte` |
| 3 | `distribution` | how bad does it get | there are fewer readings than its floor - a histogram of eight readings is a claim | Susan, 2026-09-26 | `Distribution.svelte` |
| 4 | `partsOfOne` | what is this one thing made of | the parts do not add up to the row - then each part is a bracket from the origin | Susan, 2026-09-26 | `PartsOfOne.svelte` |
| 5 | `tileStrip` | was it quiet, and which day did it fire | the reading has a useful value axis every day - that is `dateSeries` | Susan, 2026-09-26 | `TileStrip.svelte` |
| 6 | `paired` | what did the change move | a side of a row made fewer attempts than the rate floor - that row draws nothing and says why | Susan, 2026-09-26 | `paired.ts` geometry; no mounted presentation |
| 7 | `overlapTimeline` | what was happening at the same time | the reader wants totals - a timeline is the worst shape there is for a sum | Susan, 2026-09-26 | `frontend/src/routes/console/RunTimelinePanel.svelte` |
| 8 | `flow` | where did they go, and where did they leave | never - where the panel is narrow the same call returns the stepped list | Susan, 2026-09-26 | `Flow.svelte` |
| 9 | `pairedScatter` | do these two move together | it has fewer readings or fewer subjects than its two floors - and it never draws a trend line | Susan, 2026-09-26 | `PairedScatter.svelte` |
| 10 | `runSeries` | what changes from one run to the next | runs have no known chronological order, or horizontal distance must represent elapsed time rather than run sequence | Susan, 2026-11-11 | `RunSeries.svelte` |
| 11 | `scoreIntervals` | where a saved draw sat on the score scale, and what its draw contained | interval edges, support or the applied bounds have been inferred from returns | Susan | `ScoreIntervals.svelte` |
| 12 | `diagnosticGrid` | which intersections have the most of a measured outcome | rows or columns do not share their declared denominator, or missing cells look like a measured zero | Susan | `DiagnosticGrid.svelte` |
| 13 | `precisionRecall` | which trade-offs the observed scores support at a cutoff | pooled cohorts or interpolated points would be mistaken for observed cutoffs | Susan | `PrecisionRecall.svelte` |
| 14 | `statusBlocks` | how each UTC day's discrete runs ended, and where volume or faults clustered | runs are continuous measures needing a value axis (use `dateSeries` or `runSeries`), or each day has at most one boolean reading (use `tileStrip`) | Susan, 2026-11-29 | `StatusBlocks.svelte` |
| 15 | `drawSliceDistribution` | where one attempt actually drew its pairs | unequal score widths are given unadjusted count heights, or selected-attempt counts have not been verified | Saved draw geometry | `frontend/src/routes/console/judgement/JudgeDrawHistogram.svelte` |
| 16 | `cutoffBubbles` | which timed article records share a reported summary cutoff and how their work and length compare | sizes or endings are inferred, or a selected sample is presented as a threshold or a cause | Susan, 2026-12-05 | `CutoffBubbles.svelte` |
| 17 | `timingBubbles` | which days depart most from typical timing in the same word band | bubble size compares raw timings between bands, or small samples are coloured as comparable | Susan | `TimingBubbles.svelte` |

A drawn-score histogram uses saved interval widths for each share per 0.01 of
score. A coarse interval has the same area as a fine one with the same count
on either linear part of the score axis. A labeled break may compress a wide
lower tail but never omit its draws or change the denominator. The
[Judgement panel](../../architecture/publishing/console.md#judgement-draws-the-nightly-judge-record)
owns the previous-day comparison, provenance markers and availability states.

`runSeries` connects adjacent measured runs and follows the
[shared inspection rules](the-rules-every-console-chart-obeys.md#a-chart-with-a-shared-column-prints-every-series-together-in-a-fixed-strip)
for sample dots.
Null draws no mark and breaks the line; zero is a real reading. `keepUnmeasured`
keeps known run columns and readouts even when all values are null, with no
value ticks or marks. Position in the sequence does not measure time between
runs.

`timingBubbles` keeps a date on the horizontal axis and a word band on the
vertical axis. When dates will not fit, chronological strips repeat the word
bands at the measured panel width. Bubble area grows with the absolute change
from the same band's typical day; a minimum visible mark keeps small changes
inspectable. Green down and red up triangles name the direction. A neutral dot
means an exact match, an open dot means measured without a comparison, and a
hatch means unmeasured. Colour reaches full strength at the window's 90th
percentile of nonzero change magnitudes. The bubble can still grow past that
point, and its exact reading, reference, difference and count remain available
by pointer, touch or keyboard. The scale is not a danger threshold.

`cutoffBubbles` is the Article detail view of **Model calls cut off at the length
limit**. The daily all-call count stays the default. Both views use the same
answer. Detail takes just one selected digest accounting day, initially the
latest with a plottable summary cutoff or else the newest day in the open window.
X is the recorded UTC article end, including the date when it falls on another
day. Y is recorded item work in minutes, with parked wait already excluded.
Bubble area is proportional to post-cap source words within the selected day;
zero words uses a point, not a minimum-size bubble.

The summary slot alone determines the glyph: a ring for `length`, a muted
filled mark for another reported ending, a dashed outline when no ending was
reported. The bracket at the side spans the shortest and longest **plotted**
cutoff work readings, not a time or word threshold. Size and ending keys stay
outside the plot. At most four direct labels favour the duration extremes and
first and last cutoff; they move out of the way or yield if they cannot fit.
The shared readout keeps the original time, exact work and words, ending,
run and source for every plotted record, even without a direct label.
Arrow keys and touch step controls reach coincident bubbles without moving them.

Five rules hold every type.

- **A type is a pure module that returns its geometry or `null`.** Never an empty
 geometry: that draws an empty frame, the one picture in which a quiet pipeline
 and a broken fetch look the same. On `null` the component draws the empty state
 it was handed, with the sentence that says which nothing it is.
- **Every number a type uses is an argument, and a floor has no default.** No
 module under `frontend/src/lib` reads `config/` while the page runs, so the panel
 reads the knob and passes it in. A default inside the module would be a second
 copy of the knob, and the one nobody updates.
- **A type whose drawing already exists keeps its component.** `rankedList`
 and `overlapTimeline` are drawn by the component the table names, and
 the change that first draws one of them from its geometry moves that
 component's props onto the geometry type in the same commit. `paired` keeps
 its pure geometry; the retired Summaries comparison supplies no renderer.
- **Susan's current advice is to avoid** a pie, a donut over anything but a single
 completed share, a gauge, a dial, a radar, a treemap, a word cloud, a bubble
 outside the named `cutoffBubbles` view,
 anything in three dimensions, and a bar of a rate over fewer attempts than the
 rate floor, because a listed type answers each of those questions better.
 Changing that advice is her call.
- **A panel may offer more than one view of its data** where Susan rules it needs
 one: radio buttons between types over the same query result, never a drop-down,
 and a switch that redraws and fetches nothing.

## When nobody wrote the panel, the columns choose the shape

The Data explorer page draws an answer whose question was typed by the operator, so no
panel author can name the right chart in advance. It opens on the shape its typed
columns and valid readings support, in this order. Every chart type the explorer draws is offered on every
answer, in one order, and the operator may press any of them and choose the columns
for each of its roles. A type these columns cannot support draws nothing, and its box
says what it needs, so the page still never draws a story the columns do not tell
(Susan, 2026-10-07).

| Order | Columns in the answer | Shape |
| --- | --- | --- |
| 1 | one UTC date or timestamp and at least one number; invalid days keep the date chart's refusal | `dateSeries` |
| 2 | two number columns and at most one text column; valid paired readings and distinct subjects meet both reporting floors | `pairedScatter` |
| 3 | one text column and one or two numbers; valid first-number readings have unique names, no negatives and at least one nonzero value | `rankedList`, using the first number |
| 4 | one number column whose valid readings meet the reporting floor | `distribution` |
| 5 | anything else | no tile checked, and the box says `The page does not pick a chart for these columns. Choose one under Draw it as.` |

Automatic candidates use the same role defaults and shape checks as a manual
choice. Paired and Spread keep `console.fleet_min_rows`; Paired also keeps
`console.bandwidth_min_kinds` distinct subjects. Invalid, non-finite and unsafe
numeric cells do not count as readings. A small named two-number result can
therefore rank without lowering a reporting floor or inventing a relationship
between its numbers. If no candidate passes, the table remains authoritative
and no tile is checked.

The order never replaces the operator's chart or role choices. A typed-date
answer keeps the date chart even when its day column cannot be used, with the
box saying why. With no number column at
all and no date with a true/false column, no chart can be filled, and the box says `Nothing here to draw: the answer has no
number in it.` whichever tile is checked.

**Each chart has roles, and a role lists only the columns its family fits.** The
operator picks a role's columns from a pill above the drawing, which opens a list of the
answer's columns in the answer's order, with a filter at its head. Until the operator
picks, each role holds the columns the order above always drew.

| Chart | Its tile | Roles, and what each takes |
| --- | --- | --- |
| `dateSeries` | `Over time` | `Date`: a date or a timestamp. `Lines`: up to four numbers, one for each series colour; by default the numbers whose largest value is at least `console.explorer_series_floor_share` of the largest column's |
| `rankedList` | `Ranked` | `Name`: any column, a text column first. `Rank by`: a number that is not `Name` |
| `pairedScatter` | `Paired` | `Across` and `Up`: a number each. `Name`: any column, or `Row number`, which makes each row its own point and is the default where the answer has no text column |
| `distribution` | `Spread` | `Values`: a number |
| `partsOfOne` | `Side by side` | `Name`: any column. `Bars`: two to four numbers other than the default name |
| `tileStrip` | `Which days` | `Date`: a date or timestamp. `Mark if`: a true/false column |
| `flow` | `Flow` | `Stage`: any column. `Arrived` and `Went on`: a number each. `Dropped`: zero to four numbers |

Side by side reads rows in answer order, up to `console.explorer_rank_max`,
and names the remaining rows in a tail line. Each bar starts at zero and no
row prints a total. Checked bars take the explorer's series colours in answer
order. NULL leaves that bar off its row; it does not become zero.

Which days maps true to filled, false to outlined and NULL to absent. It prints
`true`, `false` and `null`. It carries no numeric reading or threshold. Its UTC
days come from the same day selector as Over time, including a selected ledger's
lost day inside the answer's span. It draws a fact per tile and has no trend
floor. Its model-rule declaration says that the page does not know which
settings changed inside the span.

Flow passes the measured plot width against `frame.breakpoints_px[0]` to the
shared geometry. A narrow chart or counts that do not form one flow return the
shared stepped list and its own explanation, not a second drawing rule.
Every chosen count must be present and non-negative; every stage name must be
distinct, and something must arrive at the first stage.

A choice redraws from the rows in memory and fetches nothing. It holds across runs on
the page while the new answer still has each column in a family its role takes, and a
role whose column has gone takes its own default again. Choices are never saved with a
question and never carried in a link. A chart that cannot fill its roles says what it
needs in one sentence, the same whichever role is empty, such as `Nothing here to draw:
Spread needs a number column for Values.`; the empty pill shows which. A ranked list
refuses a name that is in more than one row, a value below zero, and a column that is 0
or null on every row, each in a sentence of its own.

A column counts by its type's family
([../console-design.md](../console-design.md#data-explorer-prints-the-engine-answer-as-written)):
a number is a whole number or a decimal, a date column is a date or a timestamp
of any precision, `timestamp_ns` included, and a text column is text, `uuid` and
`enum` included. A list of numbers is not a number, and a time of day is not a
date.

**A row's day is the UTC day of the instant its date or timestamp names**, not
the day its text prints. The engine prints a timestamp with a time zone with an
offset of its own, so `2026-10-06 00:30:00+01` is 23:30 UTC and falls on 5
October.

**A day the chart cannot place stops the date chart, and the sentence names it.**
The date axis holds days from year 1 to year 9999. A date column that holds
`infinity`, a year past 9999 or a date `(BC)` draws no date chart, and the panel
says which column holds which value, as the table prints it: `Nothing here to
draw: the column "day" holds infinity, and the chart can show only days from
year 1 to year 9999. Keep only those days in the question to draw it over time.`
The operator can find that text in the table and filter it out (Reader,
2026-10-06). Several rows on one UTC day stop it too, and the sentence names the
column, because the operator can now pick another: `Nothing here to draw: the answer
has several rows a UTC day in "day". Group by day in the question to draw it over
time.`

**A NULL is no value, never a zero.** The date chart breaks its line on a day
whose number is NULL, as it does on a lost day, and the ranked, paired and spread
charts leave that row out. A floor counts the rows that carry a number, so a NULL
can leave a chart too few to draw, and the too-few sentence names the floor it
missed and says it counted `in the answer`: readings, or for the paired chart,
names. The paired chart's main figure counts the points it draws, and the ranked
list's last line counts every row it did not draw.

**A NULL day is no day, so the date chart leaves its row out and says so.** The
chart draws every row with a day. Its floor, its main figure and the columns it
calls too flat to draw count only those rows, and the note under the drawing says
how many it left out: `1 row holds null in the column "day", so the chart does
not draw it. It is in the table.` A spread of the same answer needs no day, so it
still draws those rows. A date column that holds only NULL draws nothing and says
`Nothing here to draw: the column "day" holds only null. Give "day" a date in the
question to draw it over time.` (Reader, 2026-10-06).

The rule is strict because a generic query page can only know column types, not
whether a number is good or bad. It never colours a cell as a verdict, never
draws a trend through unordered rows, and never invents a chart type outside the
vocabulary above. The no-chart sentence is part of the answer, not an alarm:
text-only answers are normal, and a chartless result still keeps the chart
panel's height so the page does not jump.

## The house style every chart type draws with

| # | Module | What it owns | Drawn by |
| --- | --- | --- | --- |
| 1 | `scale.ts` | the band, linear and time scales, each reading its range from the frame. The time scale is UTC wherever it runs | - |
| 2 | `axis.ts` | a value axis - its ticks, their words and the room between labels. A date axis is `dayTicks` in `frontend/src/lib/charts/frame.ts` and has no second home | - |
| 3 | `ordered-colour.ts` | the ordered ramp, which is one token in steps cut at the quantiles of the whole record; the reserved grey; and the hatch for a known thing with no reading | - |
| 4 | `motion.ts` | one duration and one easing from the motion tokens, and reduced motion as a hard stop | - |
| 5 | `empty.ts` | the drawing of each nothing a chart can be in. The words are `frontend/src/lib/console/waiting.ts`'s, and it mints none | `EmptyState.svelte` |
| 6 | `spread-paint.ts` | the paint of a spread band and of the readout swatch that keys its edges: the series' token mixed toward the page surface at `--chart-spread-mix`, in one function so the two cannot drift | - |

**On this console d3 is a maths library, not a drawing library.** Scales and path
generators only; Svelte owns the page. A `select()` inside a component has left
the house style, and so has a hex colour: colour comes from `--chart-1` to
`--chart-8` and the tint tokens, as a custom-property reference.

**A chart with nothing to draw keeps the chart's height and says which nothing it
is.** A wait is the reserved box below, shimmer and all, and says nothing. Every
other nothing is a box of the same height with one sentence in it:

| State | What happened | What the box says |
| --- | --- | --- |
| Quiet | the window was read and held nothing | the quiet sentence, naming the preset that would reach a day with rows |
| Missing | the pipeline never wrote those days | the missing sentence, so a gap is not read as a dip |
| Too few | the rows arrived, fewer than the chart's floor | the floor and the count - `Only 42 of the 160 readings this chart needs are in this window, so it is not drawn.` |
| Unreachable | a fetch did not come back | its sentence, on the warn tint - the only one of the five that is a fault |

**A failed fetch prints its sentence inside the box here**, which is not what the
reserved box below does. On the house style each panel asks the query door for
its own slice, and the door answers with the date it could not reach, so the
failure belongs to the panel rather than to the page. A panel still drawn the old
way keeps the reserved box's rule until it moves.

## The packages a chart type may import, and what each costs

| # | Package | For | Status |
| --- | --- | --- | --- |
| 1 | `d3-array` | binning, quantiles, tick steps | installed |
| 2 | `d3-scale` | every scale in `scale.ts`, and the ordered ramp's cuts | installed |
| 3 | `d3-shape` | the lines, the stack and the flow's ribbons | added 2026-09-27 at 3.2.0, with `d3-path` 3.1.0 and both type packages: 417,659 bytes of `node_modules`. The four generators the types use weigh 2,403 bytes gzipped (6,819 minified), and a route ships them only once it draws a type |
| 4 | `d3-sankey` | the flow's layout | added 2026-09-28 at 0.12.3, with `@types/d3-sankey` 0.12.5. It brings older second copies of `d3-array`, `d3-shape` and `d3-path` into `node_modules`; the layout it adds to a route that draws a flow is about 2 KB gzipped - see the design rationale |
| 5 | `d3-axis` | - | **refused.** It would fork the measured label-thinning rule `dayTicks` owns |
| 6 | `d3-selection`, `d3-transition` | - | **refused.** Svelte owns the page |
| 7 | `d3-scale-chromatic` | - | **refused.** A library ramp collides with the confidence ramp |

The umbrella `d3` package re-exports all four refused ones, so the test refuses it
with them.

## A typical reading and the worst one are one mark, not two bars

A **range mark** is a track with a fill and a notch. The fill runs to the median
and the notch stands at the named upper reading. A maximum is the worst one; a
percentile must name its rank instead. The distance between them is the spread,
read by eye rather than by subtracting two sentences.

**The native caller compares machine kinds, not retired shard-board cells.**
`Time for the same work by CPU` has separate prefill and decode lists.
`slowerMachines` in `frontend/src/lib/console/machine/records.ts` supplies each
kind's middle time and 90th-percentile marker over its comparable article readings.
`MachineCharts.svelte` passes those rows to `rankedList`, with the reference
CPU's median for the same token workload as a named rule in seconds, and the
configured article floor.

**What the reader loses, named.** A range mark says nothing about the shape
between its two ends. Different distributions can share the same median and
upper reading. A percentile notch also says nothing about the worst item above
it. That is a question for the distribution or the native slowest-article list,
not a reason to call the slowest tenth a maximum.

Every drawn value, upper reading and reference rule contributes to the shared
scale. A rule is a comparison, not a clipping limit.

`rankedList` takes optional `range: {high, count}`, `ends: {end}`, `segments`,
`context` and `status`. A row may carry only one of the three mark shapes.
The shared divisor includes every drawn value, high, end and named rule.
`order` is `largest-first` by default, or `smallest-first`; `max` caps the rows.
The `tail` sentence accounts for the rows outside the cap.

A range requires `minCount`, the caller's article floor. Below it the row draws
no mark, follows every drawn row, and says `Too few: 12 of the 20 articles a row
needs.` A status is a word pill, not a tint. Named `rules: [{at, label}]` draw
dashed uprights at their value, with their name. Susan's ruling: a range remains
a ranked-list row, not a tenth chart type.

`RankedList.svelte` takes `RankedGeometry`. `rankedGeometry` preserves a kept
caller's keys, formatted values and tie order. Its `rangeTrack` and `endsTrack`
snippets draw the native ranked rows. `rangeMark` lives in `d3/rankedList.ts`;
the native record helper supplies the readings, not a second drawing rule.

## A mark with two named ends is not a range mark, and it says which end is which

A range mark has a typical end and a named upper end, and the reader learns that shape
once. **A mark whose two ends are two different measurements is a different
mark**, and giving it the range mark's field names would have taught a reader to
read a floor as a median. So it carries its own names.

**Articles with the least memory left** uses one measured bar. It shows the
lowest recorded available memory, not memory held or an end-of-item reading.
The shared GiB scale ends at the largest recorded capacity among eligible
articles. Each row names its own machine capacity and displays at most two
decimal places. A measured zero stays visible as a labelled, empty bar; a
missing or invalid memory pair does not rank.

The colour scale runs smoothly from dark red at zero to green at the end of
the shared GiB scale. A bar reveals only the portion up to its recorded
available memory, so a short bar never turns green just because it is the
longest among the articles shown. The labelled gradient and printed amounts
show how much is left, not a safe or critical threshold.

The panel no longer ranks memory held. It cannot show how long the machine
stayed at the low point or how it recovered; that would require memory samples
over time.

## A dated line declares which settings it can compare

The date-series contract requires one `ModelRule` in `opts.rule`. It is either
`{changes: [{date, kind, words}], note}` or `{declined: reason}`. A declined
reason has at least five words. The component derives `data-model-rule="yes"`
or `"no"` and `data-model-rule-none` from that same value.

A settings change draws a thin dotted vertical in `--chart-change` ink; a
checker-only change keeps its neutral dotted vertical. Neither uses the paint
of a target or scale guide. Each lies before its day's column, between that
column and the preceding one. The first-column boundary lies at the frame's
left edge. Both changes on one date draw only the settings line, but retain both rows in
`ReadoutInput.events`. Their words are under the plot, never on it. A non-null
note prints as `data-model-rule-empty` with no changes, otherwise
`data-model-rule-note`. Susan and Andre: the declaration and mark must never
disagree, and a checker change must not look like a settings change.
Given dated changes but no caller strip, the geometry supplies the recorded
series' strip. A caller strip keeps its formatting; matching rule-event rows
are included once, not twice.

`dateSeries` also accepts named horizontal `rules: [{at, label}]`, one shared
`domain: [low, high]`, and point `spread: {low, high}`. The domain must contain
all readings, spreads and rules. Stacked domains also contain zero, so every
segment's start and end stays inside the frame. A spread lies behind its series
line, painted by `spreadPaint(token)`: the series colour mixed with the page
surface at `--chart-spread-mix: 0.30`.

A series that carries a spread must name its two edges as `spreadLabels: {low,
high}`. `dateSeries` refuses one that does not, and refuses one drawn as a stack,
which draws no band. Its readout then holds the series' own row followed by one
row for each edge, so the tooltip and the strip print the figures that bound the
band, and the two edge rows take `spreadPaint` as their swatch, one colour with
the band. An optional `unit` on the series is printed after each of those
readings, so a share reads `92%`. Faithfulness is the one caller, with
`Median (p50)`, `Lower quartile (p25)` and `Upper quartile (p75)`.

The value axis says that unit too, so the axis and the strip cannot disagree
about it. Where every series on the axis names one unit, each tick is the shared
number style followed by it, so a faithfulness tick reads `95%` and not `95`.
Series that differ, or none that names one, leave the ticks bare. A caller that
draws its own strip, or whose ticks need more than a suffix, passes
`valueFormat: (value) => string`, which writes every tick of that axis and wins
over the unit. Hardware prompt reuse is the one caller, so its axis reads `0%`,
`50%` and `100%`. It is a primary-contract option: `LegacyDateSeriesOptions`
refuses it, as it refuses `domain`.

For a duration stack with space between bars, `reconciliation: { work, overlap }`
takes two named `SeriesInput` readings. A day with either reading must have both
and every stack part. The stack's total minus the non-negative overlap must
equal work. Stage heights do not shrink: a bracket shows positive overlap and
a solid crossbar marks work. Ordinary stacks still refuse negative parts.

The optional `companions: { stem, dot }` inside `reconciliation` gives each
independent reading a lane beside the stack on the same value scale. Neither goes into
the stack or its deduction. A stem starts at zero and uses a short baseline
tick at measured zero; a dot plots its value, including zero. Either can draw
without a work stack or the other companion. Null leaves its lane empty.
The key names the marks and the readout preserves their separate readings.
The [daily time split](../../architecture/publishing/what-the-pipelines-route-draws.md#where-an-items-time-went)
uses the stem for Parked wait and the dot for Recorded elapsed.

`distribution` requires `scale: 'linear' | 'log'`. Log readings, rule values and
domain ends must be positive; its bins are cut at powers of ten. Its optional
domain contains every reading and named rule. Two charts or small multiples
receive the same domain so the same value has the same position. The kept
`TimeHistogram` accepts an optional positive domain in seconds. A pooled window
that crosses a setting change says so in the panel note rather than drawing a
date on a value axis.
Its optional `barToken` sets both the bars and their readout swatch. Omitting
it keeps `--chart-1`; the cumulative line keeps its separate established colour.

The kept `StageTimings` accepts an optional structured `rule` with the same
declaration, boundary, note and readout-event meaning. A declined comparison
must not become a claim that no setting changed. Legacy `modelChanges` retains
its existing drawing when `rule` is omitted; a caller cannot provide both.

Fowler and Susan, 2026-10-10: named `LegacyDateSeriesOptions` and
`LegacyDistributionOptions` overloads preserve old call signatures. They admit
only old options; new date rules and domains require the primary contracts. An old
date caller receives the explicit decline `This caller supplied no record of
settings changes.` This is an unknown comparison, not evidence of no change.
These internal arguments have no persisted-history migration.

An optional `KpiCard.lede` raises its figure to `--text-3xl`. Its optional `rule`
declares the same value and prints its note; its date-series trend draws any
dated marks. A scalar card invents no date axis. Without either prop it keeps
its old drawing. `FailureList` requires identity-free `ranking` rows and stage
radio choices. The rows contain only `date`, `stage`, `outcome`, `code` and
nullable `failed_rule`. The chosen stage ranks its recorded failed rules, states
that stage's failed-row divisor, and counts unnamed rules separately.
The configured cap prints a tail count. There is no identity-bearing `rows`
mode, cause/source list or item-detail expansion in this component.
Its daily trend and unknown-rule count derive from the same recorded rows on
both routes; neither claims source breadth or distinct-article counts.

Every drawing declares `data-chart-type` and its readout. Date-series and
distribution columns use `readoutOf`; record shapes use `factsOf`. Kept parts,
tiles and flows with no supplied readout keep their key or printed counts and
declare `data-readout-none`, with Susan's reason. This exception leaves some
legacy facts without a visible inspection strip. Native `title` tooltips are
removed; complete mark names remain accessible. Supplied readouts and the
explorer's optional Flow count verdict retain their existing behaviour.

## A colour belongs to a quantity, not its position

`frontend/src/lib/console/series-tokens.ts` assigns named quantities their colours.
`partsOfOne.quantityByLabel` explicitly maps display labels to those names.
It cannot be combined with an explicit caller `tokens` array. No component
guesses a quantity from display text. The named role travels with both the
mark and its key; an undeclared series in a categorical stack uses its position.
Single-measure charts use the measurement role. A spread uses its series'
colour. See the [design system](../design-system.md#design-tokens) for when
to use a named role or a positional slot.

## A reading and the window it is read against are one track

A **span track** is a band and an upright. The band runs from the lowest reading
the window holds to the highest, and the upright stands where the newest run
read. Whether that run was unusual is then one look, rather than three numbers a
reader converts and subtracts.

**Why it exists: a sentence cannot be compared with the sentence beside it.** A
reading followed by its span in prose, in a different unit from its neighbour and
with its ends buried mid-paragraph, makes a reader do the conversion by hand
before they can say which of the two was the odd one this run. Two tracks make
that comparison free.

**No panel draws a span track today.** These are design rules, not an installed
chart helper. `charts/span-track.ts` was removed because no production caller
used it. `console-host-spans.spec.ts` checks the retained native host, article
cost and independent-clock readers; it does not certify a drawn span track.
A panel that adopts the shape must supply its geometry and check the band
against the readings printed beside it.

**Native Hardware keeps its own arithmetic.** Declared record adapters live in
`frontend/src/lib/console/machine/records.ts`; counters, article cost and clock
comparisons retain their actual native maintainers. They do not depend on a span-track
helper. A future span drawing must compute its band and marker together so two
pieces of markup cannot disagree about the same reading.

**What the reader loses, named.** A span track says nothing about the shape
between its ends, and nothing about when in the window each end fell: a figure
that drifted steadily and one that jumped once and held draw identically. That
is a question for a series over runs, which is a different grain - `Whether the
slowest articles are getting slower` on `/console/machine/` is the panel built
for it, for a different figure.

**An absent span is said, never drawn.** Where no run in the window recorded the
figure the panel says so in words and draws nothing, because a band of no length
would report a window that read the same thing every day. Where the window has
both ends but they sit closer than one pixel at `console.chart_width`, the span
is printed and the band becomes a mark - the sub-pixel rule applied to a band
rather than to a split. A run that recorded nothing keeps the band it cannot be
placed on: the window still measured something, and the missing upright is the
fact.

**A figure with no span is not given a track.** A count of the slots a server was
started with has no low-to-high window to place a run inside, so it is a line of
text. The range rule binds a figure with a span, and nothing else.

## A reading that is quiet on most days is a strip of tiles, never a line

Configured callers pass `console.tile_min_px` as `TileStrip.tileMinPx`.
Its default is six: after two one-pixel borders, four pixels remain, twice the
two-pixel gap. At a crowded width the strip keeps only the newest days that fit.
The pure `tileWindow` result counts each earlier state, for example `63 earlier
days: 2 fired, 58 quiet, 3 not recorded.` The count never treats an unrecorded
day as quiet. The first and last visible day use `dayTicks` words below the strip.
Shared axes set `showAxis` on the last strip only.

Susan, 2026-10-10: an omitted `tileMinPx` preserves legacy layout; the chart reads
no hidden config and contains no duplicate default. New configured callers gain
the minimum. Overflow loses individual older-day marks, but keeps their counted
states and correct visible-day readout alignment.

> **A rare event has no useful value axis.** Draw one tile a day at a fixed
> height, in three states, and lead with the finding in words.

A rare reading is one that sits at zero or is absent on most of the days in the
window and matters enormously on the few where it does not - a processor another
tenant took, the kernel reading the model's weights back off disk. **A line or an
area over days cannot draw one, and the reason is the value axis.** Auto-scaled,
the axis takes its top from the largest day in view, so a window whose worst day
was trivial draws exactly like a window whose worst day was severe and the reader
learns nothing from the shape. Fixed to the threshold instead, almost every day
is a flat line on the floor, the panel looks broken, and the reader stops
opening it. There is no third setting.

**So the panel is a strip: one tile a day, or one tile a shard, and the tile
carries a state rather than a height.** Three states, never two:

| State | What it means | How it is drawn |
| --- | --- | --- |
| Not recorded | The run predates the column, or the machine did not answer | A blank cell, visibly different from a quiet one |
| Recorded and quiet | The reading was taken and sat under the first threshold | An outlined tile |
| Recorded and fired | The reading crossed the first threshold | A filled tile |

**Two states would be the default failure**, because the archive for a new
column is mostly absent and an absence drawn as a quiet day is a panel claiming a
clean machine on every run that predates its own instrument.

**Two thresholds a signal, and both are config knobs.** The first decides whether
the tile fills; the second decides whether the panel's headline sentence names a
worst case. One threshold cannot do both: a bar low enough to catch a day worth
looking at is far too low to be worth a sentence. They are declared as
`console.<signal>_marked` and `console.<signal>_named` in
[`config/appearance.json`](../../../config/appearance.json), the contract refuses
a `_marked` above its own `_named`, and moving either is a config edit with no
source change (Guardrail #6).

**The panel leads with the finding as a sentence and the strip is the
evidence.** A panel whose finding is only a shape makes the reader do the
reading, and the whole point of a rare-event panel is that it is scanned and not
studied. **The strip is the same height whether or not anything fired**, so an
operator who has learned where it sits checks it in one glance and the page does
not reflow on the morning something goes wrong.

**Where the underlying figure changed meaning on a date, the strip prints the
correction.** A reading that was collected differently before some date is two
readings sharing one name, and a panel that draws both without saying so reports
a clean past. The processor-lost strip carries that sentence because the busy
figure counted stolen time as ours until 2026-09-20
([../../architecture/sources/item-health.md](../../architecture/sources/item-health.md#what-the-processors-did-and-what-was-taken-from-them)).

## A console panel reserves its room, and names which nothing it is holding

> **A reserved box with no failure state lies, and a failure state with no reserved box shifts the layout.** They are one decision.

Native ledger panels keep independent query states and reserve their own frames.
They do not wait for telemetry months or draw dates and numbers before an answer.
A retry re-asks failed queries without replacing successful answers; the
query's returned range remains beside its readings.

For retained month-backed readers, a fetch splits one "nothing" into
four - and three of them would draw the same unmarked gap, so **a quiet pipeline
and a broken fetch would be the same picture.** That is the exact pair this
section exists to tell apart.

| State | What happened | What is on screen | What the operator does |
| --- | --- | --- | --- |
| Waiting | the month files are in the air | the axis frame, its ticks, and marks that shimmer | wait |
| Quiet | every month arrived and held nothing | the panels' own empty sentences, plus one line naming the preset that reaches a month with rows in it | widen the window |
| Missing | the pipeline never wrote those months | the panels' own empty sentences, plus one line naming the months in words | nothing - it is real |
| Unreachable | a month was asked for and did not come back | the reserved shape, and one warn-tinted line naming the month, what is drawn instead, and a retry that names its own subject | press it |

**The box appears where a panel's own words would be false, and nowhere else.**
That is the whole rule, and putting the box in front of every non-ready state is
the shape to refuse: a panel with rows on the way that printed "nothing is on
record" would be wrong for the next second, and one whose month did not arrive
would be wrong outright - those are the two the box takes. An empty window and a
real gap are the other way round: the band chart already says "No summaries in
this window" and the failure list already says what it found, and three precise
sentences beat one general one. **What no panel can say for itself is which of
the three settled nothings it is holding**, so that is said once, above the
panels and beside the control that governs the window. The box carries no words
at all for the same reason: a dozen panels each repeating one page-level fact is
a dozen announcements of one thing.

Five rules hold under that table.

- **The box is exactly `console.chart_height` tall, in both the states it
 appears in.**
 The panel's real box must hold its size while data arrives, except a panel
 named as fetched. The title, strip, band, window control, carry line and glance
 grid above it must also stay in place. A CSS height alone does not prove that
 nothing moved under the cursor.
- **An empty plot draws its axis frame and its tick marks and no numbers.** A
 tick label needs a value and there is no value, so a number printed there would
 be invented. Both come out of the same `frame` and the same margins the real
 charts use, and the box carries no tint of its own, so the axis sits on the same
 ground the real charts' axes do. Measured over the committed token values:
 `--chart-axis` reads 3.2:1 in dark and 2.58:1 in light on a panel, against
 2.76:1 and 2.38:1 on a tinted box. The waiting frame is exactly as legible as
 the chart it stands in for, neither louder nor quieter.
- **A skeleton mark takes `--color-rule-strong`, and that was measured rather
 than picked.** The sunken surface reads 1.06:1 in dark and 1.13:1 in light on a
 panel - a block nobody can see is not a block, and in light it was gone until
 the sweep crossed it. Rule-strong reads 1.61:1 and 1.48:1: plainly there, and
 still well under the weight of a drawn mark, which is what a placeholder owes.
- **Every skeleton on the surface is on one timeline.** The sweep is switched on
 by a single attribute on an ancestor, so every block starts its animation in the
 same frame and a test can state the property in one line: every animation
 reports the same `startTime`. Out of phase, a dozen sweeping boxes read as a
 dozen broken things rather than as one page waiting.
- **The sweep starts late.** `console.shimmer_after_ms` is how long a wait has to
 outlast before it is worth drawing as one, so a fetch that lands first never
 animates at all. **It ships at 400 as a declared estimate and not a
 measurement** - see the design rationale below.
- **Only a failure takes a hue.** A quiet window and a real gap are normal, and a
 page that tints normal things like faults teaches its operator to stop reading
 the tint.

**And a retry names its own subject.** `Try again` is shorter and it is what the
shape asks for, but a button read out of the sentence above it then names
nothing. `Try August 2026 again` is three words longer and true on its own. It
re-fetches only the months that failed: a retry that re-fetched the whole window
would spend an operator's connection on months already in hand, and would blank
panels that are answering correctly.

## A stacked chart offers lines only where no data is re-shaped

Stacked says what the mix is and how big the total got. Lines say what one series
did on its own, which a stack hides the moment one band halves while its
neighbour doubles. Both questions are worth answering, so the chart offers both
shapes - **but only where one builder call returns every shape the panel offers**,
never two calls and never a second fetch.

What the rule protects against is **two derivations that can disagree**, where a
reader who finds both has nothing on screen saying which to believe. The
strongest form of it is mechanical and is the one to prefer: pass the identical
`SeriesInput` readings to `dateSeries` and change only the stacked option.
`console-chrome.spec.ts` compares native lines and stacks against the same dates,
values and readout. This is a shared shape contract, not a claim that current
FailureMix or Hardware prompt reuse offers a shape switch. FailureMix draws one
stack of failed-row counts; native prompt reuse draws one stacked bar a day per
call, the cached share of its prompt tokens.

One control per panel, never one per series and never a preference that follows
the reader across the site. A Sankey is not a line and a histogram is not a
stacked bar; forcing the control everywhere would mean massaging data to fit it.

## A comparison drawn in one unit can be confidently wrong, so it carries both

**Reading and writing are two quantities only if you count them.** Counted in
tokens they are one quantity in two directions, and so are they counted in
seconds. What the two counts do not have to agree about is which side is bigger,
and where they disagree the unit is the whole answer.

**Reading is batched prefill and writing is sequential decode, so a tall token
count is not a run that spent itself reading.** Tokens and seconds answer
different questions. The retained `readAgainstWritten`, `workValues` and
`workSeries` helpers in `charts/machine.ts` can supply both units.
The native `What a run reads against what it writes` panel currently draws token
totals; it offers no unit switch and makes no elapsed-time claim from those counts.

**A unit switch qualifies only when one result supplies both units.** An item
row enters `readAgainstWritten` on its two token counts. Of those rows, only
ones with both `prefill_ms` and `decode_ms` enter the duration sums.
`items` and `timed` retain those separate coverage counts; no timed row leaves
either duration sum. A run with no paired clock remains null in seconds,
not zero. A switch must state that timed coverage rather than silently claiming
that every token-qualified row recorded a clock.

**A caller offering both units measures each unit's own ratio and prints it**,
so the 20x threshold is taken from the data drawn rather than assumed - and where one unit passes 20:1 the
smaller series takes its own row in that unit only. **What the reader loses,
named:** a unit switch is a state to remember, and an operator who reads the
panel in tokens on Monday and in seconds on Tuesday is comparing two pictures.
The panel opens on the same unit every time and prints the unit beside the ratio,
which is the most a switch can do about that. This is a rule for a caller that
offers the switch, not an extra control on native Hardware today.

## A chart says how much of its window it measured, once, above the plot

On `Time per item, by stage`, one footnote per series says one window-level fact
once per line, and a fourth stage would say it a fourth time. **The count is the
defect, not the length**, so shortening each note fixes nothing. One sentence,
and five rules hold it.

- **Once per chart, whatever the series count.** The fact is about the window,
 not about a line.
- **Above the plot, not below it.** A reader meets a broken line before he meets
 the sentence that explains it.
- **The denominator is the day's own item count**, never the sum of the stages'
 totals: one item waits on all three, so summing counts it three times. Where
 the stages reached different amounts of the same days the numerator prints as
 a range, because picking one stage would be arbitrary.
- **Nothing at all where the window was measured in full.** A sentence that only
 ever says "all of it" is noise, and `SPARSE_COVERAGE` is the line it has to
 fall under - see
 [../../architecture/publishing/telemetry-series.md](../../architecture/publishing/telemetry-series.md).
- **The open-dot legend is a second sentence in the same paragraph**, printed
 once and only where an open dot is drawn.

Not in the hover strip: `ChartReadout` is one contract capped at
`chart.readout_max_share` and it prints one column's values, so a window-level
sentence there would be a second thing that strip means. The retained
`StageTimings.svelte` prints one coverage paragraph for the chart.
[console-timings.spec.ts](../../../frontend/tests/console-timings.spec.ts)
checks the shared coverage arithmetic and sentence independently of the number
of plotted series.

## Design rationale

**Automatic charts must be drawable.** Column counts alone can select a paired
plot below its reading floor. Reusing the role and shape checks lets a small
named answer rank without changing shared floors or manual choices.

**`console.shimmer_after_ms` ships at 400 and 400 is a declared estimate, not a
measurement.** Guardrail #10 refuses an unmeasured number the right to justify a
design, so this one justifies nothing: nothing about the shape of the console
depends on it, and the knob decides only whether a wait short enough to be over
already gets animated on its way past. No median payload arrival exists to derive
it from. What would settle it is in
[../../reference/pipeline-cost.md](../../reference/pipeline-cost.md). Taking the
measurement inside a user-interface row was refused: a user-interface row is not
a measurement harness, and a number measured on a laptop's loopback would be the
wrong number twice over.

**The vocabulary shipped before any panel used it.** A vocabulary and its first
panel in one change cannot be reverted apart, and the vocabulary is the half more
likely to need editing. What that costs: until a panel draws each type, its
component is checked by rendering it on the server against a geometry the test
built, not against a real ledger. Authority: Susan, 2026-09-26.

**Four d3 packages are refused by name, so nobody re-argues them.** Each would
fork a rule this console already owns: the axis package the measured
label-thinning in `dayTicks`, the selection and transition packages Svelte's
ownership of the page, and the colour-ramp package the eight chart tokens.
Authority: Susan, 2026-09-26.

**The hatch's angle is passed in, and has no default.** A pure module cannot read
config, and a knob that nothing reads is a knob whose substitution test cannot
pass, so `console.absent_hatch_degrees` is minted by the change that first draws
the hatch, beside its reader, and `absentHatch` takes the angle and the stripe
spacing as arguments. The hatch means "a known thing with no reading" and nothing
else. Signed timing gaps are not unknown readings; the
[run timeline](../../architecture/publishing/run-timeline.md) reports them in
article detail, not as regions on its elapsed axis. The absent-reading stripes sit on the
page surface and never over a grey fill, because flat grey already means "not
recorded" and a hatch on grey would read the same. Authority: Fowler, Susan and
Carmack, 2026-09-27.

**d3-sankey lays the flow out, and the funnel's own rules are put back on it.**
Guardrail #8 prefers a library to arithmetic this project writes itself, and
writing our own is a person's call; on 2026-09-28 the maintainer took the library.
d3-sankey 0.12.3 is its newest release, from 2019. It depends on `d3-array` 1 to 2
and `d3-shape` 1, so it installs a second, older copy of each beside the ones this
console pins - measured 2026-09-27 in a scratch install, `d3-array` 2.12.1,
`d3-shape` 1.3.7 and `d3-path` 1.0.9, 445,686 bytes of `node_modules`. The flow
imports the layout and not the link generator, whose stroked lines the filled
ribbons replace, so a route that draws a flow ships about 2 KB gzipped more - the
maintainer's estimate, taken without a new measurement, beside the 2,825 bytes measured
for both generators on 2026-09-27. **Two rules are the funnel's and not the
library's, and the flow applies them after the library runs.** Every node sits in
the column of its own depth, because the library's default sends a node with
nothing leaving it to the last column and would put every drop at the far edge.
And each column is stacked again from the shared top edge, because the library
spreads a column's spare height between the nodes in it, which moves the main line
off the edge the funnel is read along. `frontend/tests/chart-vocabulary.spec.ts`
asserts both. The funnel's own cases - a drop of zero, a stage that lets more
through than the next one counts, a narrow column, a short one - stay ours to
handle before the library is called. The bundle gate weighs pages and data files
and not scripts, so it cannot see a package either way. Authority: maintainer,
2026-09-28, overturning Fowler, Susan and Carmack's ruling of 2026-09-27 that the
layout be written here.

**A floor missed is "too few", never "refused".** `unreachable` means a fetch that did not come back, and `refused` means a question the page or the engine would not run, and a floor missed is not a failure:
the rows are real and there are too few of them for the shape to mean anything.
So it has its own word in `waiting.ts` beside the other nothings, and its sentence
names the floor from the value the panel passed in. `paired` applies its floor
row by row and side by side, so one thin row draws nothing and says why while the
rest still draw, and it is null only when every row missed. Authority: Fowler,
Susan and Carmack, 2026-09-27.

**A NULL is left out of a chart, not drawn as zero.** A zero that was really an
absence is the one number nobody checks
([../console-design.md](../console-design.md#a-console-figure-says-what-it-counts-in-words)):
drawn, it pulls a line to the floor and puts a reading nobody took in a spread's
lowest bin. A floor and a figure count what the chart draws, so the panel never
claims more readings than it shows.

**A band and the key to its edges share one paint.** The band is drawn by
`DateSeries.svelte` and keyed in a readout `dateSeries` builds, two places that
would drift the first time the mix moved if each wrote the colour. `spreadPaint`
is the one place the mix lives, in a module of its own because `ordered-colour.ts`
answers a different question, the steps of an ordered ramp. What it costs: a
module of one function, and a series that draws a band must also name its edges.

## Design rationale

Maintainer, 2026-10-08: these three charts carry only the shared changes they need,
through optional props. Existing callers retain their drawing. The explorer
supplies the common readout API, so pointer, keyboard and touch read the same
values. Native title tooltips are not a second readout; legacy callers without
a supplied readout keep the explicit printed-facts exception stated above.
No new chart library, type classifier or picker behaviour is added.

Flow's optional explorer readout also places the last column's labels toward
the plot's interior. A label outside the last node would be clipped at the
panel edge. Callers without this readout keep their label positions.
Spread's existing static chart/readout has a labelled focus group in the
explorer. Tab reaches its numbers after Values, with no stop for an empty role
slot. Its shared component and all other callers stay unchanged.

Jony, 2026-10-09: the existing chart-choice group may scroll horizontally to
show the checked tile. Its stillness check compares tile positions and word
starts in that group's content coordinates. All other boxes remain in viewport
coordinates, and the chosen tile must be wholly visible inside the group's
client aperture. Scrolling is not a layout change.

Susan, 2026-10-09: when every bar in the drawn prefix is zero/null, but a later
row has a positive bar, the box names the prefix and directs the reader to the
remaining table rows. Saying there are no rows would hide real records. This
does not change the cap, answer order or whole-answer zero/null refusal.

Susan, 2026-10-09: a diagnosed non-flow cannot claim that a count went through
every stage. Its lede is the last stage's literal Went on reading, such as
`last: 6 went`. Valid flows, including valid narrow lists, keep the completion
lede. The shared module exposes its existing count verdict only when the caller
requests it. One cached geometry supplies both headline and drawing; the module's
note, comparison and list remain unchanged.

Jony, 2026-10-09: Flow's stage width comes from `--space-3`; its branch gap
comes from `--space-2`. The existing measure pass resolves inherited tokens to
CSS pixels, including rem conversion. Theme/config substitution therefore
changes the geometry without a source edit. Frame margins are not spacing
tokens, and the old engine drawing's gap belongs to that other drawing.

## See also

- [../console-design.md](../console-design.md) - what a figure may say, and in what words.
- [the-rules-every-console-chart-obeys.md](the-rules-every-console-chart-obeys.md) - the thirteen rules these shapes obey.
- [how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md](how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md) - the panels that draw the range mark and the two-named-ends mark.
- [../design-system.md](../design-system.md) - the tokens, ramps, motion set and sufficiency gate.
- [../../architecture/publishing/telemetry-series.md](../../architecture/publishing/telemetry-series.md) - the grain every figure was measured at.
- [../config/appearance.md](../config/appearance.md) - `console.*`, the knobs these shapes read.
- [../../../frontend/tests/chart-vocabulary.spec.ts](../../../frontend/tests/chart-vocabulary.spec.ts) - holds the chart-type table and `frontend/src/lib/charts/d3/` in step, and walks every import for a refused package.
