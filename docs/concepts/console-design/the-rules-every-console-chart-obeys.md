# The rules every console chart obeys

**Last Updated**: 2026-12-22

Thirteen rules settled once so that no panel argues them again. Twelve are chart
craft - what the drawing may do. The thirteenth is the question the panel
answers, and it catches more failures than the other twelve together. Under them
sit the three shapes every panel reaches through: the ranked list, the date axis
and the readout strip. **Each rule carries its reason, and the reason is the
load-bearing part** - a rule quoted without it is a half-quote, and a rule whose
reason has stopped holding is a rule to change.

What a figure may say in words is [../console-design.md](../console-design.md);
which shape a panel reaches for is
[the-mark-shapes-a-panel-may-reach-for.md](the-mark-shapes-a-panel-may-reach-for.md).

## Thirteen rules hold for every chart on this console

- **A fixed value domain is allowed only where the ceiling IS the comparison, and
  then the panel prints the ceiling beside the figure.** Everywhere else the
  domain comes from the data drawn, niced by the scale library - which is what
  `linearAxis` already does. A fixed axis over adaptive data wastes the plot; an
  adaptive axis over a limit deletes the comparison. **Five things are not "the
  data drawn". Four of them widen the domain rather than replacing it; the fifth
  narrows it, and is allowed only on the condition written beside it.** Each is
  named with the shipped site that proves it, because an exception nobody can
  point at is an exception nobody can check.
  - **A limit the panel exists to measure distance from** - 16 GiB of runner
    memory, the model's reading limit - **joins the values the domain is built
    from**, so the limit is a line on the plot and a breach still draws past it.
    It is never the axis maximum, which would clip the breach at the line and
    hide the one reading the panel exists for. Shipped twice: `targetbar.ts`
    runs its track to the larger of the value and the target, and the context
    panel on `/console/machine/` builds its axis from the drawn extent rather
    than from the limit it is measured against.
  - **A share or a cumulative percentage runs 0 to 100**, because a curve that
    stops short of its own top reads as a curve that has not finished. Shipped in
    `TimeHistogram.svelte`, and in `PromptReusePanel.svelte` on
    `/console/machine/`, whose stacked bars run 0 to 100 percent of each day's
    prompt tokens. Native failure mix draws stage counts, not rate lines. Its
    failed-row share stays in words with its recorded-row divisor.
  - **A ratio against a baseline is symmetric about that baseline and carries a
    minimum width**, or a two percent change fills the plot and reads as a rout.
    Shipped as `swapScale` in `series.ts`: no change is 100 percent and that
    point is the axis centre, and `minHalf` holds the half-width at 25 percentage
    points however small the real spread turns out to be.
  - **Every plot a panel means the reader to compare shares ONE domain.** A
    per-plot domain inside one panel deletes every comparison the panel was built
    for. Shipped in the five tail plots on `/console/machine/`, which take one
    `linearAxis` over the extent of all five.
  - **A distance far smaller than the population it sits in takes a window
    around the limit instead**, and every value outside that window is counted at
    the edge with its own figure printed rather than drawn. This is the one case
    that narrows the domain, so it carries a condition: **the breach side has to
    stay inside the window**, or it is the clipped breach the first case already
    refuses.

  **The cost this rule accepts, stated rather than hidden:** an adaptive axis
  re-nices when the reader moves the window, so the same panel on two days is not
  comparable by eye. `.nice()` bounds that to whole tick steps and the readout
  strip carries the figure - a reader who wants the number reads it, a reader who
  wants the shape gets a full plot. Audited 2026-09-17 across
  `frontend/src/lib/charts/` and its callers: 24 domains, 21 adapting and 3 fixed
  with cause. The 1 GB Pages cap is not on this list: it is arithmetic in
  `glance.ts` and never a scale.
- **A stacked series has a fixed order, stated once, unless it ranks daily
  contributors.** Elsewhere, read stays at the bottom, write at the top, and unclaimed
  and residual always last. A stack whose order moves between panels cannot be
  compared between panels, and a reader cannot learn it. Machine history
  ranks each UTC day's recorded job counts by reported L3 capacity independently,
  largest at the bottom: it answers daily job placement, not fixed stage composition.
  Tint follows the capacity's stable widest-query position, never its daily
  count; unmeasured L3 stays neutral with its exact count. The article input cut
  stack follows [the feed ranking rule](what-the-quality-and-source-panels-draw.md#article-input-length-separates-extraction-from-summarizing);
  feed paint stays fixed within the window even when its daily rank moves.
  All other stacks retain their declared series order.
- **No piecewise or non-uniform value axis.** Where a spread genuinely defeats a
  linear domain, use a log scale and label it as one. Equal pixel steps standing
  for unequal value steps is a chart that misreports by construction; a log axis
  misreports nothing, it just has to say so. A wide spread on a linear domain
  compresses the low bars honestly; a piecewise axis would hide that comparison.
- **Two series share one axis when the larger is under 20x the smaller; past that
  the smaller takes its own row on a shared x.** Measure before choosing. At 20:1
  the smaller draws under 5 percent of the plot and reads as zero. The threshold
  is a measurement rather than a taste, and the panel records the ratio it
  measured beside itself. Non-additive count pairs (such as proposed against
  published chart types) overlay an open-bottom outline frame and an inset solid
  fill from the same zero baseline while under 20:1, falling back to two
  single-series rows on distinct axes past 20:1. Whole-number count plots keep
  integer axis bounds and ticks (`0, 1`, never fractional steps).
  Summary prompt use, room and slot capacity keep one token scale even when
  their ranges differ more: equality and zero room have meaning only on the
  shared axis. The inspection marks and exact readout keep small readings visible.
- **A panel may carry a shape switch or a grain switch where ONE builder call
  returns every shape it offers.** Never two calls, never a second fetch. That is
  what preserves the reason behind the no-re-shaping rule - two derivations that
  can disagree - while allowing a cumulative line and a shard-or-item grain.
- **A switch control sits top right of its own panel, and it is radio inputs.**
  Two named states a reader can see both of beats one state and a verb. Top right
  because the control belongs to the panel rather than to the page.
- **Every measured chart has a visible hover tooltip, never hover-only facts.**
  Use the shared typed reading mechanism, not native titles or a panel-specific
  tooltip. Keep the strip or printed list and keyboard/touch access, because a
  phone has no hover.
- **A segment under 1 px at `console.chart_width` is not drawn as a segment.**
  Where a split's smallest band falls below that, the split becomes a printed
  figure and the bar draws whole. A band the browser cannot paint leaves a
  legend entry with no mark, which can make a small value look like zero.
- **A legend key for a series with no committed rows is deleted, not drawn
  empty.** A key for an absent series is a claim the data does not support.
- **A figure with a span is drawn as a range, never written as two sentences.**
  Value, low, high, one track. Figures that each have a span, each written as
  prose, are sentences no two of which can be compared.
- **A panel whose title asks a trend question draws a time axis.** A ranked list
  answers "which is biggest", never "what is changing". The title and the shape
  have to agree, or one of them is wrong.
- **Bar thickness comes from one place and a bar is never thickened to fill
  vertical room.** Room left over goes back to the panel. A thick bar reads as
  importance; thickness is not a variable here, so it must not vary.
- **A panel serves _is it working_ or _what is broken_, and names which. A verdict
  panel sits above the panels it verdicts.** A verdict takes the central value or
  the count and covers every subsystem. A break takes the extreme and the
  individual that owns it, and covers every candidate in one subsystem. A panel
  whose title asks one question and whose shape answers the other is the
  commonest defect on this console: of the eight panels that failed review on
  2026-09-17, five failed on this rule and only three on their drawing. **What a
  scattered verdict costs the operator:** he reads every panel on a route and
  only then reaches the one that tells him whether to trust the readings.

Which surface answers which of the two questions is
[../../architecture/publishing/console.md](../../architecture/publishing/console.md);
this page rules how the drawing may read.

## Ranked by magnitude, in one shape

Ranked rows and nested comparisons respond to their own container width, not
the viewport. A half-width panel on a wide screen uses stacked rows when its
columns would otherwise squeeze out the track. Every row still shares one
column set and one scale; no reading is clipped or shortened to make it fit.
Fitted threshold labels occupy their own text band above the track rather than
floating into a row's context. On narrow rows the context spans the full width.

The operator asks the same question of most of this console: which one is worst.
A date sort cannot answer it - the source that cost the digest the most articles
sits wherever it happens to fall, and the source nearest its yield mark
sorts below a feed that has failed harmlessly for a month.

`RankedList`, `TargetBar` and `Sparkline` in
[../../../frontend/src/lib/components/](../../../frontend/src/lib/components/) are the
shape that answers it. Their arithmetic is in
[../../../frontend/src/lib/charts/rank.ts](../../../frontend/src/lib/charts/rank.ts),
`targetbar.ts` and `sparkline.ts`, not in the markup, so the number a list prints
and the bar it draws come from one place.

- **Ranked by magnitude, never by date.** A date sort is a log. It is the right
 shape for exactly one thing on this console - the item list behind a selected
 cause - and the wrong shape for every ranking above it.
- **The list prints its own divisor**, as a sentence: `A full bar is 38 cuts.` A
 bar scaled to a hidden maximum can be read for order and cannot be read for
 size, and nothing on the screen says which of the two the reader has.
- **Capped, with the tail in a sentence.** The sum is printed only where adding
 the hidden magnitudes means something: counts add, distances do not, and a list
 of distances says how many rows are missing and nothing else.
- **The two empty states say different things.** `Nothing has recorded an article
 length yet.` means the ledger cannot answer. `No article was cut short in these
 7 days.` means it answered no. Reading the first as the second is the same
 mistake as reading a null as a zero.
- **No row is tinted.** The order is the ranking. A word beside the name carries
 a status where a row has one, because colour is one signal and never the only
 one.
- **A threshold is a marker on the track, never a subtraction the reader
 performs.** `41%` means nothing until the yield mark it is judged by is on
 the same track. `TargetBar` draws the track at the threshold's own scale, the
 fill at the value, and a rule at the threshold. It takes the confidence ramp
 only where the threshold is a health fact - a source's yield against its mark
 is, and a policy limit somebody chose is not, so tinting one would invent a
 verdict nobody agreed to.

The bars and the trend lines are markup, not charts. Seventy target bars in a
feed table would be seventy chart instances, and markup is also what still draws
with JavaScript off. `sparkline.ts` and `targetbar.ts` export the shape both
drawings read, so the two can never disagree about where a marker sits or what
counts as near.

A trend line takes one colour and never the trend ramp. A rising failure count
and a rising published count are the same shape, and green on the first would be
a verdict the page never measured.

**A generic `Table` component is refused, and these three are what replaced it.**
The console's problem was never table markup - it was that a table is the wrong
shape for "which one is worst", and a generic table makes the wrong shape cheaper
to produce. What is shared instead is a shape with an opinion: one order, one
divisor, one tail sentence, two empty states.

## A date axis is thinned by measurement, and a dropped date keeps its mark

One helper: `dayTicks` in
[../../../frontend/src/lib/charts/frame.ts](../../../frontend/src/lib/charts/frame.ts).
Every hand-written date axis on the console calls it.

**A count cannot hold at two widths.** `chart.tick_density` picks the columns
that carry a tick mark, and then the labels are measured against the room the
plot actually has and dropped in whole steps until no two touch. So the knob is a
**ceiling and never a target**: it can take a label away and it can no longer
force one on. Measured 2026-08-31 on the built console at 390px, before this
rule, four axes drew their dates 13.6, 7.4, 26.1 and 1.9px on top of each other.

Mounted console drawings use the configured small type's computed CSS-pixel
size, leading and tracking, plus browser-measured text widths. The same metrics
reach frame margins, row-label gutters, date thinning, value-axis clearance and
the SVG text. `ChartConfig.label_style` supplies the existing config projection
where needed; optional frame metrics preserve the legacy and reader defaults.
Before measurement, `LABEL_ADVANCE_EM` remains the conservative string estimate.
A CSS-only font increase over unchanged geometry is not a valid substitution.

**A dropped label keeps its tick mark.** A reader counting columns needs the grid
even where the date is gone, so the marks come from the ceiling and only the
dates thin.

**An endpoint label uses the room around its actual column.** At a plot edge it
faces inward, because a centred label there would be clipped. Inset date columns
pass the plot bounds to `dayTicks`: the first label can face left and the last
right when that room exists, or remain centred when only half a label fits
outside. Two dates near the middle must not lose one label merely because both
were pointed into the gap between them. A lone date stays centred. `tickAnchor`
still supplies the inward rule for value axes whose endpoints are the edges.

Native date charts use the same date grammar: `2026-08-25` is how the ledger
spells a day and it is not how a page says one.

At wide, tablet and phone widths, no two labels on one day axis may overlap, and
none may be drawn outside the `svg` that would clip it.

## A chart with a shared column prints every series together, in a fixed strip

One contract, one builder, one implementation. A chart hands its numbers to
`readoutOf` in
[../../../frontend/src/lib/charts/readout.ts](../../../frontend/src/lib/charts/readout.ts),
and
[../../../frontend/src/lib/components/ChartReadout.svelte](../../../frontend/src/lib/components/ChartReadout.svelte)
prints what comes back. The builder is where the rules below are enforced, so a
chart cannot pass them by writing its own strip: it refuses a series whose length
is not the column count, drops a series with no reading in any column, and
refuses an empty string or a bare dash as a value, because a blank entry reads as
a zero. A number stays a number until the one `format` each series carries turns
it into words. It binds every chart on the console whose marks sit on a shared
column - four series or one - and the rules are not negotiable per chart:

- **A standing strip below the plot plus an additive visible hover tooltip.**
 Both resolve the same typed reading through `readout-view.ts`. The tooltip
 sits beside the pointer, fits within the viewport and cannot intercept input.
 It closes on leave, Escape, scrolling, resizing or a change to its source
 data. The strip stays available without hover and retains its exact selection
 and reserved room.
- **Every series at the hovered column, at once.** Comparing four series must
 not cost four hovers. The strip is the legend as well, so the four numbers a
 reader compares are printed once rather than twice.
 Machine placement is the explicit compact projection: its actual mark key
 selects only that qualified machine's count out of the selected UTC day's
 recorded jobs. Day space shows the day and total only. The short standing
 summary is supplemented by complete per-machine counts, known zeros, speed
 context and job details on keyboard/touch day selection. Other charts keep
 their full-column defaults.
- **As wide as the plot, with its entries side by side.** `chart.readout_max_share`
 is 1: the strip may take the whole width of the plot above it, and its entries
 lie along one line and wrap only when the next one does not fit. Each value
 keeps the room its widest reading needs, so an entry does not shift sideways as
 the pointer moves from `9` to `1,204` - and never more room than the strip is
 wide. A day nothing measured prints its not-measured sentence once, in place of
 every entry, so that sentence is no entry's reading and holds no room in any of
 them; a phone's strip would otherwise put every value on a line of its own the
 moment its window held such a day. The strip is a CSS container and the
 reserve is capped at its width, so on
 a phone a value whose widest reading would not fit takes the strip's width
 rather than pushing the page sideways, and every value that does fit keeps its
 room at every width. Measured 2026-09-28: an uncapped reserve pushed
 the console 31 px sideways at 360 px. A share of the plot and not a pixel
 count, so the rule holds at every window width. Susan, 2026-09-28.
- **A long entry wraps as text, not as three separate boxes.** Its swatch stays
 on the name's first line and its value follows the name's last word. The
 value still keeps its reserved width. A phone must not strand the swatch or
 put a short count on a line of its own while the name has room beside it.
- **A named single-series card may use the compact strip.** The date and named
 reading share one wrapping row, with the same reserved value width and
 selection behavior. Its card title already identifies the marks, so it
 prints no colour key. At a glance uses this presentation; multi-series
 readouts keep their own heading line and keys.
- **Lines at rest; outlined dots, vertical-only guide and Operations green
  selection on inspection.**
 Repeated dots compete with the trend, especially in a dense window. Connect
 adjacent readings, never across a missing slot. Keep a dot at rest when no
 segment carries the reading or when the dot itself carries a fact, such as a
 measured zero on a log scale or an incomplete reply. Point-only plots keep
 their marks. Threshold and settings lines are references and carry no sample
 dots. Hover, keyboard and completed tap select the same column without
 requiring a hit on a dot, using `ChartCrosshair` for a strictly vertical-only
 `1px` inspection hairline (never a horizontal crosshair) paired with the
 soft inspection tint and `cursor: crosshair`. An explicitly held date adds
 a stronger band behind the marks and left/right rules with a pushpin at the
 top. The rules and pin stay at the held date while the separate inspection
 guide follows hover or keyboard inspection. Selecting the held date again
 releases it. Use the shared selection's
 `pinned` value for `DateSeries.held`; `DateSeries.picked` is a resting column
 and never draws pin marks. Show the inspected day's measured
 points in their series colours and keep coincident values at their true
 coordinates. The standing readout lists every series and does not activate a
 dot on its own. Related plots can mark the one day they highlight together.
 Missing readings get no dot.
 An inspected cumulative curve marks the containing bin's upper edge,
 never its synthetic start.
- **Reachable by keyboard.** Left and Right step, Home and End jump, Escape
 returns to rest. **Hover is never the only way to reach a value**: keyboard
 and touch can read the standing strip or open the full reading by selecting
 its day.
- **It opens on a resting column and is never blank.** When records are supplied
 at build time, the prerendered document carries that column's numbers in words.
 Browser-query panels use the same resting-column rule when records arrive.
 The panel keeps the strip's room as it fills.
- **Zero vertical jump on hover, step, or pin (`SteadySlot`).** Reserve
  selection and pin metadata in a dedicated fixed-height single-line row
  (`.steady-slot` / `data-steady-slot`) outside wrapping readout prose so
  mounting or clearing `PinChip` never adds a line, and attach
  `lockReadoutHeight` (`frontend/src/lib/charts/lock-readout-height.ts`) to the
  readout strip below it so each container width retains its high-water block
  size across readings (resetting cleanly on viewport resize). `HeadlineMetric`,
  `ChartReadout`, `RunSeries`, and `CorpusRunsPanel` follow this pattern.
- **A strip of one column names no resting column and no keys.** At the 1-day
 window, and wherever one column is all a chart drew, the heading is the column
 alone, `15 Jun 2030` and never `15 Jun 2030, the newest day`, and the hint line
 says nothing of Left, Right or Escape, because each needs a second column. Where
 one column still offers an action, the line says only that: `Click or Enter
 lists this one day's jobs.` Otherwise the line keeps its room, blank and hidden
 from screen readers, so no panel changes height with the window. Reader chose
 the words and Jony the room, on 2026-10-07.

Both ordinary and workbench console chrome mount the same `ChartTooltip.svelte`.
The shared `pointerReadout`
action resolves actual columns, `markReadout` resolves marked records and
visible tile offsets, and `hoverReadout` supplies printed tracks without adding
a duplicate strip. All send the same typed reading event to that surface.
`chart.hover_readout: false` disables pointer hover, not deliberate selection.
Touch normally selects the standing reading without raising an overlay. An
inspectable touch chart emphasizes the selected date in its standing strip.
Related cards can share one hint. Empty and reserved drawings send
no invented measurement; a selectable unmeasured column names its absence.
Long tooltip contents stay a preview when the full reading is already on the
page. A plot with a compact standing key can instead open the same full
reading on selection, with scrolling when it does not fit. Tooltip text is
text, never markup.

Small multiples with the same day columns can share one standing readout. Each
plot keeps its own focus and hover target; its selected column updates the
shared reading. A dated count bar may explicitly mark an observed zero on the
baseline without turning unavailable values into marks.

The bounded renderer inventory is the native DateSeries, RunSeries,
Distribution, PairedScatter, PartsOfOne, Flow and TileStrip components; shared
Sparkline, RunYield/RunSquares, RunLengths, StageTimings, ThroughputTrend,
TimeHistogram, SourceCutRange, RankedList and TargetBar;
FleetDots, TailTrend, AtAGlance, the memory/article-cost and
source-yield/fetch-time presentations; and the retained timeline and Judgement
drawings. New callers use these mechanisms rather than inventing another hover
protocol. Tables are printed answers, not chart marks.

Native components use the geometry they draw for selection too.
[../../../frontend/src/lib/charts/d3/DateSeries.svelte](../../../frontend/src/lib/charts/d3/DateSeries.svelte)
binds `pointerReadout` and `columnPick` to its SVG. `readoutMarks` in
`readout.ts` takes the geometry's column centres. Container measurement stays in
`observeWidth` in
[../../../frontend/src/lib/charts/frame.ts](../../../frontend/src/lib/charts/frame.ts),
so marks and hit positions use the same width.

## A chart with no standing strip says why, and no chart draws a key twice

The strip **is** the legend, and every legend sits strictly **below** its plot.
It prints each series in the colour that series is drawn in, at the column the
reader is on, so a standing key above or beside it would draw the same pair a
second time - and one fact drawn twice is how two of them drift. The native
components use
[../../../frontend/src/lib/components/ChartReadout.svelte](../../../frontend/src/lib/components/ChartReadout.svelte)
for that key and draw no second legend. Standalone keys (such as `PartsOfOne`
when no readout strip is supplied, or colour-ramp/outcome keys) sit below their
chart rather than above it.

**Write short series names in the strip.** Use "Half scored above", not
"Half of them scored above this article's own faithfulness score". The strip
already prints each series in its own colour and rests on a column without a
hover, so a reader with no pointer still sees the key.

**The strip uses the configured width and wraps only when the next entry does
not fit.** A narrow window can turn a long strip into several lines, but it must
not lose a figure or push the page sideways. Private build-time panels carry
their supplied values in the document; native-query panels fill the same strip
when their records arrive. The shared deterministic readout checks are in
[../../../frontend/tests/console-chrome.spec.ts](../../../frontend/tests/console-chrome.spec.ts)
and
[../../../frontend/tests/console-timings.spec.ts](../../../frontend/tests/console-timings.spec.ts)
without requiring a panel, width or theme browser matrix.

**A row with no swatch is a row with nothing on the plot.** "Summaries checked"
is the sample size, not a series, so it passes no colour, exactly as the
builder's `notMeasured` word does. A swatch there would be a key to a mark that
was never drawn, which is the one failure this whole section exists to name.
When a series is drawn as an open-bottom hollow outline bar, its key uses a
matching outline swatch (`swatchStyle: 'outline'`) in both the standing readout
and the hover tooltip so key and mark agree one to one.

**A shaded band is keyed by the rows for its two edges.** A band has no mark of
its own to name, so each edge is a row in the strip and the tooltip, wearing the
band's tint, and no separate band key is drawn beside the strip.

**A chart of separate records reads one record at a time, in the same strip.** A
square per run, a bar per shard, a tile per feed-day: these marks share no
column, so there is no set of series to print together, but each mark still
holds figures a reader needs. `factsOf` and `recordsOf` in the same builder turn
each mark into a subject and its facts, and the strip prints the one the pointer
or the keyboard is on. Arrow keys follow the layout the reader sees - Left and
Right along a row, Up and Down down a list, both across a grid - and a chart
that already had its own key for a record keeps it. The strip rests on the
record the panel exists to find, the worst or the newest, so it is never blank
and the panel never changes size. A tap selects a record and leaves it
selected, because a thumb cannot hover. Such a chart carries
`data-readout-records` with the count.

Voices' source strip rests on the first judged source's newest recorded day.
If no source is judged, it uses the first unjudged source's newest recorded
day. This is the newest day of that source, not the newest day across all
sources. Escape and a mouse leaving return to the same record; an empty or
absent record offers no square readout.

**No chart mark carries a `title` attribute or an SVG `<title>`.** A native
tooltip needs a mouse held still over the mark: a thumb cannot raise it, a
keyboard cannot raise it, and on a 7 px square it covers the neighbours being
compared. Every figure and every word such a tooltip held now sits in its
chart's strip, and the sentence stays on the mark as its accessible name. On
2026-09-28, before this rule, the canary console carried 121 of them inside
charts across the five routes, and 28 SVG `<title>` elements in 14 files.

**A trend line in a card or a list row reads into a strip too.** A KPI card's
line prints its strip inside the card, with no hint of its own: the card grid's
lead says once how to read a line, because eleven copies of one sentence push
each card's figures away from the number they explain. A card keeps room for its
model-change line on every day, so stepping onto the change does not push the
grid down. The failure ledger's row lines read into one strip under the ledger,
which prints the row the reader pointed at; the ledger is one tab stop for every
line, Up and Down step causes, Left and Right step days, and Escape returns to
the worst cause on the newest day. Susan, 2026-09-28.

A chart whose readings are already printed gets no duplicate strip - one target bar
that prints its own readings, a split that prints both halves and its total, a
chart with no rows in it yet, a flow whose every stage and branch prints its
count and share beside its node, a bar a day whose every part is printed in the
key under it, a span per request that prints its low, middle and high under it,
and a weight bar a feed whose weight is printed on its row. A strip there would
print what the reader is already looking at. Such a chart carries
`data-readout-none` with the reason in words. This declares why no standing
strip is needed, never an exception to the shared hover standard. Its tooltip
uses the same typed values and formatted words as the printed track.

The three declarations distinguish intentionally printed facts from a forgotten
standing reading. None exempts measured marks from visible hover.
Every drawn chart must declare one of the three. A chart that declares a strip
must draw it, without an in-chart swatch or native tooltip. The strip must
include the named mark's words and figures and print a day as `27 Sep 2026`,
not `2026-09-27`. A `none` reason names where the full facts are printed; an
attribute alone tells a reader nothing.

## Shared Console utilities

Reuse these narrow primitives across Console routes and panels instead of
reimplementing local copies:

| Primitive | Module | Responsibility |
| --- | --- | --- |
| `projectRunDaySeries` | `frontend/src/lib/console/project-run-day-series.ts` | Project runs into per-run or auto-collapsed UTC daily series without altering run order. |
| `ChartMethod` | `frontend/src/lib/components/ChartMethod.svelte` | Vertically middle-aligned `(i)` methodology popover trigger using `<Icon id="info" size={14} />`. |
| `ChartCrosshair` | `frontend/src/lib/charts/ChartCrosshair.svelte` | Strictly vertical-only `1px` inspection hairline plus optional Operations `--console-selected` botanical green column selection band (whisper on hover; fuller band + `--color-accent` hairline on pin). |
| `ChartTooltip` | `frontend/src/lib/console/ChartTooltip.svelte` | Single shared viewport-fitted hover tooltip carrying series legend colour swatches. |
| `createDaySelection` | `frontend/src/lib/console/sync-day-selection.svelte.ts` | Reactive hover, click-to-pin, step and clear selection state synced across sibling panels in a group. |
| `PinChip` | `frontend/src/lib/components/PinChip.svelte` | Dismissible `[pin Date x]` pill tinted with `--console-selected` / `--color-accent` for `HeadlineMetric` and standalone pinnable panels. |
| `HeadlineMetric` | `frontend/src/lib/components/HeadlineMetric.svelte` | Fixed 2-row (`2.15rem 1.35rem`) zero-layout-shift headline numeral + optically middle-aligned `%` movement pill (`--headline-delta-good` / `--headline-delta-bad` / neutral, never `--band-*`) + `PinChip` slot. |
| `computeDayDelta` | `frontend/src/lib/console/compute-day-delta.ts` | Pure O(1) day-over-day (`N` vs `N-1`) delta and polarity verdict over already-loaded daily series; handles start-of-window, prior zero and missing days with zero extra queries. |
| `roundBarTopRadius`, `roundBarTopPath` | `frontend/src/lib/charts/round-bar-top.ts` | Clamped `6px` SVG upper-corner rounding (`min(radiusPx, barWidth / 2, segHeight)`, `0` below threshold) with flat square baselines for stacked bar tops. |
| `lockReadoutHeight` | `frontend/src/lib/charts/lock-readout-height.ts` | High-water `min-block-size` Svelte action per container width preventing vertical readout jumps when scrubbing across 1/2/3-digit readings. |
| `HorizonBeam` | `frontend/src/lib/components/HorizonBeam.svelte` | GPU-composited wordmark-gradient progress beam (`translate3d`, `120ms` debounce, `180ms` fade-out, static reduced-motion fallback) mounted on `Panel`, standalone `Reserved`, and the sticky Console topbar. |
| `SlidingGroove` | `frontend/src/lib/components/SlidingGroove.svelte` | Neutral recessed `StoneGroove` capsule radio track with a single GPU-composited sliding thumb, shared by `WindowControl` and Corpus `By run / By day`. |

## Design rationale

**The thirteen rules landed in one commit, before any panel was redrawn.** The
rejected alternative was to let each panel row make its own call as it came to
it. Nine rows re-arguing the axis, the stacking order and the switch produce nine
answers, and a reader who moves between two panels cannot learn nine - which is
the defect the rules exist to remove, arriving by the door that was meant to
avoid the argument. The cost of settling first is that every panel row then waits
on one doc row; it was paid once. Landing the rules in the same commit as a panel
that obeys them was refused for a different reason: doctrine plus a panel cannot
be reverted without reverting the panel, and the doctrine is the half more likely
to need editing.

## See also

- [../console-design.md](../console-design.md) - what a figure may say, and in what words.
- [the-mark-shapes-a-panel-may-reach-for.md](the-mark-shapes-a-panel-may-reach-for.md) - the named shapes these rules bind.
- [how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md](how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md) - where the one-domain and no-pooling rules bite hardest.
- [../design-system.md](../design-system.md) - the tokens, ramps and sufficiency gate this page draws on.
- [../../architecture/publishing/console.md](../../architecture/publishing/console.md) - which surface answers which question.
- [../../architecture/publishing/console-charts.md](../../architecture/publishing/console-charts.md) - the chart frame these rules are implemented in.
- [../config/appearance.md](../config/appearance.md) - `chart.*` and `console.*`, the knobs these rules read.

## Data explorer table exception

The Data explorer page table is not a chart. It prints what DuckDB returned so the operator can copy names and values into the next question. Its later chart panel must still follow the chart rules on this page.
