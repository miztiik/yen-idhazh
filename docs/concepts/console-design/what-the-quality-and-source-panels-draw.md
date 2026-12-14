# What the quality and source panels draw

**Last Updated**: 2026-12-13

The panels that report what the model wrote and how the sources behaved: the
retained cards and measurements on `/console/model/`, and
the panels on `/console/voices/` that draw a source's saved countdown toward the
former retirement rule and the articles a source loses to the truncation cap.

The chart rules these obey are
[the-rules-every-console-chart-obeys.md](the-rules-every-console-chart-obeys.md).
What each panel is and where its data comes from is
[../../architecture/publishing/console.md](../../architecture/publishing/console.md).

**Daily quality figures describe each day's own articles, not a controlled
cohort.** Cards and their daily disclosure retain approved private build-time
inputs. The native writing, checking and summary-length panels instead ask their
declared browser queries. Their distributions describe the recorded mix; a
single middle cannot carry its spread.

## Retained measures are cards, and the rows are one control away

Columns of one table cannot answer the question an operator brings to it.
**Did it get worse is a vertical scan**, and in a wide table every column beside
the one being scanned is a different quantity - a count, a percent, a second, a
minute.

The section leads with one card per retained measure on an
`auto-fit minmax(220px, 1fr)` grid. Each keeps **its documented label and
explanation**, bound by `frontend/tests/console-model.spec.ts`;
**the newest recorded day's figure**, with its UTC day printed once above the grid;
**a line over at most the newest
fourteen days inside the selected window**, drawn
as markup by `Sparkline`, so each card's line needs no chart instance;
and **the change across that line**, painted from the measure's own declared
polarity.

The label set for `Model figures by recorded day`, with the sentence each one carries:

| Label | The line under it |
| --- | --- |
| Published summaries checked | - |
| Article read only in part | The article was too long, so the machine read the start and stopped. |
| Read only in part, as a percent | The same articles, against the day's own count, so a busy day and a quiet one compare. |
| Time to write one | How long the machine takes on one article. The second figure is the articles it read only the start of. |
| Model minutes | - |
| Too long to send | The article and the instructions together did not fit, so the machine was never asked. |
| Failed | - |

`Published summaries checked` counts distinct published items with a
faithfulness score, from the day metrics written by the telemetry publisher.
It is not the number of score rows or a live count for today. Missing day
metrics leave the count unmeasured, even when score rows exist.

Two of those carry a rule the others do not. **The share divides by the rows its
own flag answers for**, never by the day: `truncation_flagged` changed meaning on
2026-08-28, so a day holding rows from both sides of that stamp would otherwise
report a fact about the migration wearing a percent sign. And **`Time to write
one` carries a second figure only where the day cut something** - a dash under
every other day would be a column of absences pretending to be a split.

**`Too long to send` is expected to read zero, and that is the point of it.** At
the committed truncation cap no prompt can reach the window the machine reads
with, so the count is zero by arithmetic rather than by luck. It is on the page
so that the day the cap moves, the number that says the move went too far is
already being printed. The longest single-call prompt the committed cap can
produce sizes at 39,427 tokens, 60 percent of the 65,536 window
([../../reference/pipeline-cost.md](../../reference/pipeline-cost.md)). **What
that window is held open for is the digest call, which this counter does not
read** - it sizes at 52,874 tokens with no tables shown
([../../architecture/summarize/throughput.md](../../architecture/summarize/throughput.md#the-window-is-checked-before-the-call-is-sent)),
and the call has an assertion of its own.

**A day the model changed draws a settings rule across every line**, from the same
rows the daily table draws its dividers from. The rule carries a date and an
id and nothing else - an arrow or a delta across it would claim the swap caused
whatever the line then did, and no committed figure says that.

The grid has one shared explanation of its short history, missing readings and
pointer/keyboard inspection. Each line's strip keeps its exact date and value,
without repeating the card label, change descriptions or inspection instructions.
One native `Settings changes` disclosure retains every dated model or setting
change in the selected window, including changes before the mini charts.
Each line references that keyboard-reachable disclosure; its pointer tooltip
still names the changes on the inspected day.
Recording qualifications stay visible once beside that disclosure.
Only a change inside a card's own measured date range can produce its
missing-day warning; an older change is history, not evidence that the card's
record is missing. Markers stay on their actual measured dates. A card with
fewer than two measured days says why it has no trend.

Scorer-change markers belong to the separate faithfulness plot, not these
cards. **No card is tinted as a confidence verdict.** Its movement colour follows
the measure's declared polarity rather than inventing a threshold.

**The daily table stays below the cards, behind `Daily figures`.**
The retained readings stay available: after a card moves, the rows say which
day. It is a native disclosure, so the rows are in the prerendered document
either way and the section works with no script at all. The rows follow the
window control; the disclosure does not repeat the span. Where the table's
coverage differs, the panel names the dates separately.

**Model calls cut off at the length limit** plots daily `length` endings from
the summary and historical label calls. Normal stops remain in the daily
readout, and other reported reasons count separately from stops and cutoffs.
All nonempty reasons count in the denominator: reported endings, not all
attempts. A day with reported reasons and no cutoffs reads zero; a day with
no reasons is a gap. A cutoff can still produce a usable reply, and a missing
reason does not establish a failure. A true attempt-level failure rate would
need a record of every attempted call and its outcome.

**Article detail** uses the same rows one filed day at a time. It positions
articles by actual UTC end and recorded work minutes excluding measured parked
wait. Bubble area shows post-cap source words. Only a reported summary `length`
ending gets a cutoff ring; a missing finish reason is unknown, and a label
ending never enters that status. The bracket spans observed cutoff work times,
not a time limit or a cause. Separate status and word-size keys sit below the
plot; the shared readout names the exact article, source and run even when
individual labels cannot fit.

## Writing and faithfulness checking keep separate clocks

Writing P90 and checking median compare days within word bands, not two phases
of one measurement. On Pipelines, `writeCostQuery` reads `summarize_ms` from
item-health and [groups it by completion day and article words](../../architecture/publishing/what-the-pipelines-route-draws.md#what-one-summary-cost-keeps-its-whole-summary-clock).
On Summaries, `scoreCostQuery` reads positive `score_ms` from
summary-quality-evals by the UTC time the HHEM faithfulness check ran and by
the same evaluation row's `summary_words`. Configured summary word cuts apply
to all dates. Checking happens after the summary is written and is not another
model-writing clock. A checking bubble has its median, P95, count and reference
in the same readout. Nonpositive times are not measurements.

Both use the same bubble drawing. Neither shows an extra window-wide histogram:
pooling days removes the variation this comparison is for.

## A distribution answers what a median refuses to

A median answers "how long does one take" and refuses "how bad does it get".
The separate item-cost panel keeps its per-clock histograms and cumulative
curves when the question is how much work lies in the tail.

- **The bars double.** Each bar is one doubling of the clock, so a bar is the same
 width wherever it sits. The lowest bar has no lower edge worth a label and
 carries the console's own `<1`.
- **The two rules are taken over the values, never off a bar.** A percentile read
 out of a bin is a guess at where inside a doubling it fell, and these are the
 two figures somebody quotes.
- **Leading and trailing empty bars are dropped; a gap in the middle stays.** An
 empty span between two occupied bars is the distribution saying nothing landed
 there, not a reason to join the occupied bands.

Its readout also gives P95 and timed-check count. It does not divide checking
time by words or measure the cost of writing.

## Summary length is three marks a run

`How long the summaries came out` draws one column per run: the shortest summary
it wrote, the median (p50) and the longest. One quantity, so one colour,
`--chart-1`: the median is a solid tick and the span from shortest to longest is a
bar as wide as the tick, in the same colour tinted by `spreadPaint`. The strip's
swatches for the two ends and the median are those same paints.

The declared `summaryLengthQuery` reads the score ledger in the browser.
`model/summary-length.ts` calls `model/work.ts::runLengths` for those endpoints.
Its native middle is the upper-middle recorded length; recorded zero remains a
length. A run with no measured summary length has no column. Different runs
remain separate even when they name the same article.

**A run's length against its article is a number in the strip and the tooltip,
never a table.** It is the median of the run's summary words over article words,
which the ledger spells `compression` and the screen calls `Median (p50) length
against article`. It has no mark, so its row has no swatch. A run whose rows hold
no ratio prints `not recorded` there, a window where no run has one prints no row,
and the run's spoken sentence carries it too.

**A mark per summary cannot be drawn, and the block is the reason.** Thousands of
marks in one colour render their dense middle as a solid area, so the only marks
anybody acts on - a summary of three words, or one far longer than the rest - are
the ones the block hides. Three marks a run keep both ends and lose the block.

**Per run and never per day.** A run is one model reading one set of articles
under one set of settings, so it is the smallest thing on this page that a
change can be attributed to.

**Nothing on the chart says what a summary should have been.** The model is asked
for no length, so the chart draws no target line, no shaded band and no
short-or-long verdict: it reports what came out, and the reader judges it.

## Article input length separates extraction from summarizing

The Summaries UTC window aligns three views. The upper box shows the middle
half of evaluated post-cut input lengths (P25 to P75), the median (P50), and
the shortest and longest inputs on a log word scale. A median line stays
inside each box; none connects the days. The dashed reference
uses the current extractor's word boundary, derived by the extractor from its
configured token cap. Diamonds come from actual cut records, not that setting.
A cut that did not produce an evaluated summary can sit above the box's
maximum without contradicting it.
The daily distribution pools runs, so it does not draw run-setting changes as
if every evaluated input that day shared one setup.

The separate compression line takes the daily median of one minus summary
words divided by post-cut input words, using the two word counts written by
the work stage in `summary-quality-evals`. Negative means the summary-to-input
ratio exceeded 100% at the median. The selected day's numeric thermal meter
runs from red at no reduction to blue at the highest reduction; it measures
length, not quality. Its track spans the drawable width and retains a linear
percentage scale, including any negative readings. The blue line fits a log
axis to the selected window's positive readings, or uses a labeled linear
axis if the window includes zero or negative readings. It joins adjacent
observations smoothly, leaves gaps unjoined, and marks the selected day's
actual value. It does not change the word plot's geometry.

The lower stack counts distinct article addresses per feed and UTC day from
the pipeline's `item-health` records, comparing before and after lengths from
the same row. Rank up to five feeds by window total, with the largest daily
segment at the bottom, rank breaking ties, and only the exposed top rounded.
Colors belong to rank, not feed identity. They stay fixed within the window;
cuts outside the ranking go in the day total and are named as `Other feeds`,
not drawn as a sixth color. Measured zero has a baseline mark; missing or
unmeasured days do not.

Each plot keeps its own compact key and selected reading. The shared day
reading opens on hover or deliberate selection and gives the full input
statistics, words removed by extraction, and recorded summary outcomes for
the largest cuts. The method disclosures explain the ranking and why
extraction can succeed while the full request still exceeds model context.

## A saved countdown is drawn as an area, never as a fraction in a chip

`Saved source retirement evidence` is one row per source on
`/console/voices/`: the name, a target bar of the trailing share against the
former threshold, and a square a day beneath it. It reads the saved
source-health view at build time, so it draws the run that published that view and
nothing since, and the window control does not change it. Nothing retires a
source by it.

It exists for one decision: **was this source recovering, or counting down, when
the saved run counted?** A total cannot answer that. `41%` over thirty days and
`41%` on the fourteenth day of an unbroken run are the same number and two
completely different situations, so the panel adds a time axis and reads the run
length off it.

- **The dwell is the area.** A 2px rule in `--chart-marker` sits under the run the
 producer counted, from its oldest square under the mark to the newest square. A
 day the source decided nothing breaks no run, so the rule reads through a square
 with no share, as the count does. A row whose squares cannot hold its count draws
 no rule, and its line still prints the count in words. A `9/14` chip with no
 marked run asks the operator to trust a count they cannot check against the
 picture beside it.
- **The track is the full 0 to 100 percent share, and the marker is the former
 threshold on every row.** A per-row maximum, or a marker at a different x on
 different rows, makes a stack of bars unreadable while each one looks correct.
 The whole reason to stack them is that a column means one thing all the way
 down, and the strip below obeys the same rule: one shared date axis, and every
 date present on every row even where the source was silent.
- **Colour is never the only signal.** Each square carries its own sentence, and
 the row prints `Under the mark for 9 days running - 9 of 14.` and, while a dwell
 is running, `The saved run projected <date> if yield stayed below the threshold.`
- **The date comes from the newest day the saved view holds, never from a
 clock.** A console re-opened after midnight must not move a date the producer
 computed.
- **A countdown that retires nothing says so in words.** The comparison note, the
 lede and each countdown chip (`N days short of the former rule`) name the former
 rule, and the panel says `This record does not retire sources for the current planner.`
 While `auto_retire` is false in the saved view it adds
 `This run did not retire sources based on yield.` A judged source whose address
 the saved retirement ledger holds stays in the ranked rows, chipped
 `retired in this record`. A countdown drawn as live while nothing retires is a
 lie told in colour.
- **A source under its evidence floors is drawn, not hidden.** It keeps its full
 strip, its bar becomes a dash reading `not judged yet`, and a lead line says how
 much evidence a source needs: complete days plus decisions of its own. Hiding it
 would hide the shape, which is what an operator came for; what it has not got is
 a number anybody may act on.

A missing snapshot keeps the heading and replaces the rows with one sentence,
`No saved source retirement evidence is available.` A panel that shrinks to
nothing when its data is missing teaches an operator to stop looking at it.

## What the truncation cap cost, by source

`Sources cut short most often` is one row per source, ten of them, and it is the
only place on the site that names a source next to a number about that source.
It exists for one decision: **whether raising the truncation cap would actually
reach a source's articles.** It is a horizontal range plot on a log word-length
axis - a track from the source's shortest article to its longest, a dot at the
middle one, and a dashed rule at each cut point across every row. Everything
right of the widest rule is where the cap bites. The geometry, the margins and
the four other places the console reports the cap are in
[../../architecture/publishing/console-truncation.md](../../architecture/publishing/console-truncation.md).

- **The cap is on the chart.** This is the whole defect the plot fixes. Five
 columns of numbers were unreadable because the one number every column had to
 be compared against appeared nowhere in the section.
- **The rule comes off the rows, never off `extract.truncation_cap_tokens`.** A
 window can hold rows a run wrote under an older cap, and the setting is one
 number: a thirty-day window holds cuts at 1,923 words and at 3,846, and the
 file says only 3,846. A rule from the file also draws in a window where
 nothing was cut.
- **It sorts by count, never by rate.** Measured over the committed ledger the
 shares run 3 to 67 percent on denominators of 6 to 38 articles, so a rate sort
 puts a source with 4 cuts of 6 above one with 17 of 38 - and it is the
 seventeen that cost the digest its articles. `Share cut` is not a column for
 the same reason it is not the sort key; what a reader loses is the share as a
 number, and both counts are still on the row.
- **No row is tinted.** The order is the ranking. The confidence ramp means
 good, watch and bad about a summary, and a source at 55 percent is not broken,
 it publishes long articles. The rule itself is drawn in tertiary text rather
 than the low band: a red vertical would say the cap is a fault, and the cap is
 a setting somebody chose.
- **Ten rows and no `Show more`.** The worst seven hold 69 of 153 cuts, 45
 percent; past ten the tail is sources with a single cut in a week, and a
 control that reveals rows nobody acts on does nothing.
- **The track is the whole article, cut or not.** A track over the cut articles
 alone would answer a question about the cap with a set the cap produced, and
 it would hide how short the rest of the source's articles are - which is the
 part that says whether the cap is the problem.
- **No ledger or config name reaches it.** Not `truncation_flagged`, not
 `source_words_before_cap`, not `truncation_cap_tokens`, not `Truncated`.
- **The two empty states say different things.** `Nothing has recorded an
 article length yet.` means the ledger cannot answer; `No article was cut short
 in these 7 days.` means it answered no. Reading the first as the second is the
 same mistake as reading a null as a zero.

**Nothing is abbreviated at any width.** A source id is the ledger's own
spelling of a name, so where the name cannot sit beside the plot it moves above
the track and the row takes one more line of type.

## Design rationale

**Retiring a diagnostic removes its work, not just its marks.** The
[summary-console contract](../../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md#design-rationale)
names the lost readings and the remaining backend records. No hidden query,
source join or historical mixed-confidence aggregate replaces the removed
surfaces. Coherence remains an actual signed reading in the daily table.

**Mini-chart scope is not selected-window history.** Passing every selected
change into every short line wrongly described older, undrawn days as missing
measurements and repeated their history under each card. Scope each marker
rule to that card's measured range, retain genuine gaps there, and keep the
complete selected-window history once in native disclosure. Compact readouts
remove duplicate labels and instructions, not dates, values or inspection.

**The combined model-change comparison is permanently removed.** This gives up
one observational before/after view over different article populations.
Individual metric trends, summary cards and dated setting/model-change markers
remain, but they are not an equivalent replacement. The cut deletes local
comparison work, not measurements, producer or compact contracts, historical
records or their read compatibility.

**The summary-length marks are `--chart-1`, not the grey.** The marks and their
swatches were `--chart-8`, the grey this console keeps for `other` and `not
recorded`, so a measured length read as a missing one. One unnamed quantity takes
`--chart-1`
([a colour belongs to a quantity](the-mark-shapes-a-panel-may-reach-for.md#a-colour-belongs-to-a-quantity-not-its-position));
`--chart-2` to `--chart-5` are not used because the light theme renders them as
near-identical greys. The range is a bar as wide as the median tick, because a
1.5 px line in the 30 percent tint would not be seen. The table that printed the
length against the article is gone for the reason in
[the summary-console rationale](../../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md#design-rationale).

**A panel belongs to the question it answers, not to the route it was written
on.** Four panels left `/console/` for `/console/voices/` - the census, the
ranking weight, the failure list and what the truncation cap cost each source -
and Pipelines kept none of them. Two of the four draw a chart, so the route they
left behind lost two charts and the route they arrived on gained its first. The
rule the move was decided on is the one this page already applies to a figure: it
goes where a reader would look for it. An operator asking which feed is broken
should not have to know that half the answer is filed under "did the runs work".
Leaving copies on both routes was refused for the reason a second derivation is
always refused here - two surfaces answering one question disagree the moment one
of them is edited, and nothing on either page says which to believe.

**A window control governs the surfaces that declare they follow it, and every
surface that does not says so in type.** The saved ranking discount was reduced
over `collect.reliability_window_days` when its run happened, so a control that
redrew it would print a number no run applied. The failure and truncation panels
declare a day count, so the control governs them. Three paragraphs on Voices
carry `data-window-exempt` and each says in the reader's words which span it is
over. Unwinding the two panels' windowing was the alternative; it was refused
because the window is what makes "which source is the cap costing us most,
lately" answerable, and removing a question to protect a sentence is the wrong
trade.

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| The cut share on the run-health strip | A 16px square has no room for a number, and it answers "did it work" rather than "what did it read". |
| A histogram of article lengths | It answers what the corpus looks like. The panel exists to answer whether raising the cap would reach a source. |
| A linear length axis on the cut-short plot | The lengths span more than two decades, and linear crushes every short source onto the left edge. |
| Keeping the table and printing the cap in the intro sentence | It answers "how far past the cap" by subtraction rather than by looking. |
| A gauge, dial, donut or progress bar | Six percent on a dial is one pixel of arc. |
| A before-and-after of a cap change | Two caps over two article sets is two measurements, not a trend. |

## See also

- [../console-design.md](../console-design.md) - what a figure may say, and in what words.
- [the-rules-every-console-chart-obeys.md](the-rules-every-console-chart-obeys.md) - the thirteen rules these panels obey.
- [the-mark-shapes-a-panel-may-reach-for.md](the-mark-shapes-a-panel-may-reach-for.md) - the named shapes and the panel-level switches.
- [../../architecture/publishing/console.md](../../architecture/publishing/console.md) - what each panel is, and where its data comes from.
- [../../architecture/sources/health.md](../../architecture/sources/health.md) - what the saved source-health view publishes, and what its countdown counts.
- [../../architecture/publishing/telemetry-series.md](../../architecture/publishing/telemetry-series.md) - the grain every figure was measured at.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - the instrument log the console never quotes from.
