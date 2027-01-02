# Console Design

**Last Updated**: 2027-01-02

How a figure on the operator console is worded, coloured, ranked and drawn. This
page rules the words and the states; four pages under it rule the drawing. It is
the operator half of [design-system.md](design-system.md), which keeps the
vocabulary the whole site resolves - the tokens, the colour ramps, the motion set
and the sufficiency gate. Console-only values live in
[`console_style`](config/appearance.md#console-surface); this page defines their
meaning, not a second set of values.

Panels group evidence on neutral surfaces. Status words use the confidence
roles, movements use their own pair, and plotted series use the categorical
palette. Type and spacing distinguish route identity, panel questions and data.
Readouts remain below plots, with exact counts and the existing number format.

Eligible ledger-backed panels carry two round buttons in the panel header,
**DuckDB Query** then **Refresh**, always in that order. Their icons are as small
as the route tab icons (14px), smaller than the panel title; the tap target is
`console_style.layout.panel_action_rem` (30px), or `panel_action_phone_rem`
(32px) below 640px.

| # | The header also holds | The buttons sit |
| --- | --- | --- |
| 1 | A grain toggle | At the right end of the toggle's row, below the title; filters or the headline figure share it on a wide screen and drop below it on a phone |
| 2 | A headline figure or filters, no toggle | At the right of that line |
| 3 | Nothing else | On the title row |

Refresh rereads that panel without blanking the chart, circles the button's
outline with a beam until it finishes (a still ring under reduced motion) and
reports the outcome without moving the panel. DuckDB Query discloses the SQL
reads that fed it, labels their filed UTC dates and shows the panel window when
it differs. Copying or opening the query never runs it. Panels without a bounded
reread or a portable query omit the corresponding button, and
`console.show_panel_query: false` removes the query button and leaves its code
out of the built site. The [query door](../architecture/publishing/how-the-query-door-answers-a-panel.md#what-panel-controls-can-safely-repeat)
owns the data and coverage rules.

| Page | The question it answers |
| --- | --- |
| this page | What may a number on the console claim, and in what words? |
| [console-design/the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md) | What holds for every chart here - the domain, the stacking order, the legend, the readout strip, the ranked list, the date axis? |
| [console-design/the-mark-shapes-a-panel-may-reach-for.md](console-design/the-mark-shapes-a-panel-may-reach-for.md) | Which shape does this reading want, and what can that shape not say? |
| [console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md](console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md) | How is the machine a run drew reported, and why is no rate pooled across two of them? |
| [console-design/what-the-quality-and-source-panels-draw.md](console-design/what-the-quality-and-source-panels-draw.md) | How are the model's own figures and the sources' health drawn? |
| [console-design/how-a-console-chart-gets-its-data.md](console-design/how-a-console-chart-gets-its-data.md) | Where do a panel's bytes come from, and what may it never do to get them? |
| [console-design/how-the-data-explorer-shares-the-window.md](console-design/how-the-data-explorer-shares-the-window.md) | How do the Data explorer's regions share the window, and what holds still while you use them? |

Three other pages meet here and do not overlap.
[../architecture/publishing/console.md](../architecture/publishing/console.md)
says what each panel is and where its data comes from.
[../architecture/publishing/telemetry-series.md](../architecture/publishing/telemetry-series.md)
says at what grain a figure was measured. This page says how it is allowed to
read on screen. The bounds are Jony's and Susan's
([../../.github/agents/jony.agent.md](../../.github/agents/jony.agent.md),
[../../.github/agents/susan.agent.md](../../.github/agents/susan.agent.md)).

## A console figure says what it counts, in words

The console is read by the developer and the operator, not by a digest reader.
That sets who it is for; it does not relax how it is written. `CLAUDE.md`
section 0b binds every string in this repo, so a figure on this page is labelled
in words a person can act on and never in the name of the column behind it.

Five rules hold for every number the console prints:

- **A count of that day's items, not a score.** No value between zero and one
 reaches the screen, and a count stays exact. A share prints as a percent.
 The shared number formatter uses the declared locale and precision, never the
 machine's locale.
- **No ledger column name on screen.** `hhem`, `compression` and
 `truncation_flagged` are how the file spells it. The page spells what it
 means.
- **A dash where the ledger holds no answer.** Null and zero are different
 facts, and a zero that was really an absence is the one number nobody checks.
- **`<1` where a real measurement rounds away.** A `0` there would say the work
 was free.
- **The item count sits beside every quality figure.** A share over four
 articles is not a measurement, and a column that hides its denominator
 invites a trend that is not there. Under `console.min_attempts_for_rate` a
 figure prints its counts and no share, in a strip and in a mark's name as in
 a sentence. The count is the
 one the share is taken over, and the floor counts it.

**Use statistical names for statistical readings.** Name the central reading
`median (p50)`, not "the middle article" or "the middle request". Name the
duration cutoff `p90 (90th percentile)`, not "slowest tenth": about 90% of
durations lie at or below it, with the slowest tenth above it. For throughput,
the slow end is instead p10; never relabel a duration percentile as a speed
percentile. The interquartile range is `p25-p75`; its edges are the
`lower quartile (p25)` and the `upper quartile (p75)`. Existing percentile
calculations remain unchanged: observed-rank and interpolated readers retain
their established conventions.

**A count that leaves a run out says so, and says what still counts the run.**
On Hardware, inconsistent run records are excluded from the count. A native
disclosure immediately below that count keeps the recording notes and run
exclusions together. Its closed summary flags missing recording or measurement
being off, names the excluded-run count and states that their articles still
count. It is not a hidden healthy verdict.

The body retains every recording date, missing-record count, refused-run ID,
row count and reason. Article-based figures still include the refused runs'
articles; the run count does not. Where no run qualifies, print the count as
zero, never claim that no run was recorded. A disclosure keeps those
qualifications beside the count without displacing the first useful comparison
on a phone.

**A fixed benchmark figure never appears on the console.** It was taken on
another machine against another workload, so a gap between it and a run reads as
a regression nobody measured. Those numbers stay in
[../reference/pipeline-cost.md](../reference/pipeline-cost.md).

## The empty state is the panel, not a replacement for it

A panel that vanishes when it has nothing teaches the operator that the
measurement does not exist. The heading and the explanatory sentence stay; only
the figure changes.

Hardware can count a recorded job without knowing its processor or independent
prompt speed. Article timings and server counters cover different populations;
one missing reading must not remove the other. The
[Hardware publication contract](../architecture/publishing/console-machine.md#what-may-not-be-pooled)
defines which readings may be joined.

Seven states have fixed wording, held in
[../../frontend/src/lib/console/recording.ts](../../frontend/src/lib/console/recording.ts):
measurement off, sampled below 1.0, days the machine was timed and nothing
scored the summaries, days the server's own counters were not written down,
recording started mid-window, a day that published and lost what it
measured, and a chart that cannot show a setup change because the score record
did not read. Only the dates and counts inside them are computed, and every one
is derived from the ledger that is missing - **a date that is not true is worse
than no date**. None is apologetic, none is styled as an error, and none is a
banner across the page: three panels can be in three different states on one
day. Summaries keeps the first six after the record notes and before the first
section. Hardware keeps the same ordered evidence inside its recording
disclosure, immediately below the run count. Measurement being off remains
explicit in its summary. The order is off, sampled, started, then the days one
instrument covered alone, so even empty panels retain their recording context.
The seventh sits on the two charts it is about. Susan chose the words of the
first five on 2026-08-30. On 2026-10-07 Reader and Jony chose new words for the
measurement-off line and for the two lines about days one instrument covered
alone, and Reader for the started line. Later that day Reader and Jony chose the
words that open the started line and the words of the seventh, and Jony its
place.

**A panel keeps its own line for a nothing the route's note also states.** It
says it in the note's words and never points at the note. On Hardware the
platform-mix panel says `The machine record is not packed yet.` when that record
has no packed day, which the route's note says too: the note sits several panels
above, and is not always on the page when the box is empty. Jony chose to keep
the panel's own line, and Reader chose its words, on 2026-10-07.

Two of them are worth reading twice. **A sampled figure is never scaled up** -
multiplying a quarter-sample by four publishes an estimate as a measurement,
which Guardrail #10 forbids. And **no string names a config key as if it were a
word**: it is `Measurement is off`, never `host_fingerprint is false`, because a
term from a subsystem is not a term for a user (section 0b).

**The measurement-off line names only a day the open window shows.** It is
worded once for each window the control offers. A window that holds a recorded
day names the newest one. A window that holds none says so, and names the
narrowest offered window that reaches back to the last recorded day, or says
that no window here does. It says nothing has been recorded at all only of a
record whose index names no row, in every window. Where the page has not read
what would make a claim true - a record not packed or not loaded, a window that
holds no packed day - it says only that measurement is off and how to turn it on.

**On Hardware, a run has the server's figures only where a shard reported one
of the two cells the server itself wrote** - the prompt tokens it read and the
seconds it spent reading them. A run is formed from the machine record or the
article record, so a run of article rows alone, or of a machine record that
holds the probe and the clocks and neither cell, has none. The page's first line
counts every run in the window, then how many of them have the server's
figures: `127 runs in these 30 days, 75 of them with figures from the model
server itself.` The started line, the line about days the server's counters
were not written down and the measurement-off line read the same runs, and the
runs the box under the first line names as well: a refused run's machine
records can hold those cells, written twice and disagreeing, so its day is a day
the server's figures were written down, though the first line does not count the
run. Nothing samples those counters - the sampling rate is the scorer's, and
only the machine record's own switch turns them off - so Hardware prints no
sampled line about them. Reader chose the first line's words, and Jony agreed,
on 2026-10-07; Fowler ruled which runs count, and on 2026-10-08 that a refused
run counts by the same cells.

**The started line names only a start the open window shows, and only a true
one.** It opens on what started - `Server figures started on 20 Sep 2026.`,
`The machine record started on 17 Sep 2026.` - so two started lines with two
dates on one page read as two instruments, never as one fact with two answers.
It is worked out once for each window the control offers, from the whole
read. The instrument's first day is the first day it ran in what the route read -
a day it recorded, or a day whose record was lost - and that is its true first
day only when the read reaches back to the oldest named day of every record it
draws on (the server's counters live in the machine record alone). A
record whose indexes name a day before the read may hold a day the instrument
ran before anything the read holds, so the instrument gets no started line, and
no day before the read is opened to learn it. The line prints in each window
that shows the instrument's first day, names it, and counts the days of the
window before it that had a run. On Hardware, a day whose only run the box under
the first line names is one of them. An instrument whose rows begin after its record
did - the machine identity in the machine record - is named on its own first
day. Once a record's first month is packed into one file, its indexes know the
month and not the day, so when the widest window starts inside that month, after
its 1st, no window prints a started line: no line rather than a false date.

**The line about days one instrument covered alone names only days the other
could have answered, and each day once.** On both routes the article record is
the instrument that answered: on Summaries the scorer's figures are missing, on
Hardware the server's own counters. The line is worked out once for each window
the control offers. A day the missing record holds or recorded lost is a day it
answered, and a lost day has a record note of its own. A day after that record's
newest packed day is not packed yet, and a record that did not read answers
nothing, so neither gets the line. The started line speaks for the days before
the instrument began, and while measurement is off the off line speaks for the
days after the newest one recorded, so this line names only the gaps between.
It names the days and never counts them - `There are no quality figures for
1 Oct and 3 Oct 2026.` - and where every day on screen is one of them it uses
the window's own words, `these 7 days` or `this one day`. Hardware's line claims
no score: it says only where its speed figures came from. While the sampled line
prints, this line does not: below a rate of 1.0 most days have no row of the
sampled instrument on purpose, and naming them would call the sample a gap.

**A chart that cannot show a setup change says so, and never that nothing
changed.** On Hardware two charts mark the days the pipeline that writes the
summaries changed. A day's marker comes from the run record, which names what
each run ran, and for the days before it did, from the score record's rows,
which carry no digest after that. So when the score record has not been packed
yet or did not load, a chart loses a marker only on a day the window shows that
had a run, that no run record names, and that comes before the run record first
named what ran: a later day that published nothing has no marker with the read
or without it. Those two charts then say, after the sentence about the dashed
rule,
which days, why - in the record notes' own words for each fault - and that the
chart shows every change on the other days: `This chart cannot show whether the
setup changed on 8 Sep to 12 Sep 2026, because the score record has not been
packed yet. That is a step not yet run. This chart shows every change on the
other days.` Hardware charts never print that nothing changed: a missing dashed
line already says so, and the sentence would claim days the page cannot see.
Reader chose the words, and Jony the place, on 2026-10-07.

## A record that had not begun, a quiet day, and a record that was destroyed

They are three states and they send an operator to three different places, so
they may not share a sentence. A day with no file at all is the first. A day
whose file is empty and that published nothing is the second. A day that
published articles while its record kept no row is the third: **what it measured
is gone**, and that is a different errand from an instrument that had not started
yet.

**The derivation is one join and it carries no judgement.** The digest for that
date carries articles, so a run worked; the record opened a day file and kept no
row, so what it measured is gone. Hardware printed for a day before the record
shipped gets the sentence that the flags and the cache **start on the day the
machine record ran** - without the third state, the one day the console existed
to report reads as the one day nothing had happened yet.

**A day proved lost is never counted as a day before the recording started.**
Counted in that gap it would date the instrument's own start to the day AFTER
the loss and hand that date back as the reason for it.

**The states are named in `data-` attributes, not only in the sentences.** A
page whose state can be read only off its prose can be checked only by looking
for a sentence, and an assertion that a sentence is absent passes as happily
when somebody renamed it as when the defect was fixed. `data-machine-record`
carries one of `recorded`, `off`, `lost` and `none` on every build.

## Figures use configured number formatting

Console figures use the shared formatter. It reads its locale and significant
digits from `visuals.number_format` in `config/idhazh.json`, never from the
browser. The Data explorer remains the exception: it prints the engine's answer
as written. The hypothetical currency panel is absent; the
[Hardware rationale](../architecture/publishing/console-machine.md#design-rationale)
names the lost scenario readings and the retained measurements.

## Data explorer prints the engine answer as written

The Data explorer page is the exception to the console rule that translates ledger columns into prose. Its table prints column names, decimals, nulls and dates exactly as the engine returned them, because the operator writes the question and types those names back into the next one. Cells still render as text, never as links, images or HTML.

**The page reads a column's type one way.** One function, `classifyType()` in `frontend/src/lib/console/explorer/type-family.ts`, puts the type name the engine prints into one family: a whole number, a decimal, a date, a timestamp, a time, an interval, true/false, text, bytes, a list or a struct, or other. A timestamp is any precision, `timestamp_s`, `timestamp_ms` and `timestamp_ns` included, with or without a time zone. Text includes `uuid` and `enum`, and bytes is a `blob`. A list or a struct is that whatever it holds, because `timestamp[]` is a list rather than a time, and a name no rule knows, such as `bit`, is other. The engine prints an alias by its own name, `INT` as `INTEGER`, so no alias is listed. The table prints and sorts a cell by its column's family, the chart opens on the shape the answer's families choose and the reader may choose another chart and its columns, with the families deciding which columns each role lists ([the mark shapes](console-design/the-mark-shapes-a-panel-may-reach-for.md#when-nobody-wrote-the-panel-the-columns-choose-the-shape)), and the type label takes its family's colour (below).

A whole number groups its digits from five digits up, so `2026` stays `2026`, and one longer than fifteen digits prints its exact digits. A decimal prints at most three places, and a non-zero one under 0.001 in e-notation. A date prints as the engine prints it, `2026-10-02`, with every digit of a year past 9999 and ` (BC)` after a year before 1, and a timestamp as `2026-10-02 08:24:32`, with milliseconds only when they are not zero. True/false prints `true` or `false`, a blob prints its size as `{n} bytes`, and a list or a struct prints its JSON text in the data font. Anything else prints the engine's text, and a NULL prints `null`. Numbers stand right-aligned. The first press on a column's name sorts a number or a day high to low and anything else A to Z, with NULLs last both ways. In a number column `inf` sorts above every number and `-inf` below every number, and `nan` and `-nan` name no number, so they sort with the NULLs. A day sorts by the UTC instant that its text names, to the nanosecond, whatever the browser's time zone is. A timestamp with no zone is UTC, and a timestamp with a zone moves to UTC by the offset that it prints. Text that names no instant, such as `infinity`, sorts with the NULLs. Only a number column draws in-cell bars, so text that holds digits draws none.

## The Data explorer colours a type by its family, and marks the browsed table

Every column type the page prints, in the column rail and under each header of the answer table, is in the data font at `--text-xs` and in the colour of its family. Text and numbers wear `--type-text` and `--type-number`, which are the editor's string and number colours, so one kind of value has one colour everywhere on the page. Dates, timestamps, times and intervals wear `--type-time`, and true/false wears `--type-truth`. A list, a struct, a blob and a type no rule knows stay in the tertiary text colour. Whole numbers and decimals share a colour, as `42` and `3.14` do in the editor. The type is always printed in words, so the colour is a second signal and the page has no legend. The family comes from `classifyType()` (above), and `typeColour()` in `frontend/src/lib/console/explorer/type-colour.ts` maps it to a token: the label is painted with exactly that token, and a list of times takes the tertiary colour, because it is a list. In the answer header only the type word takes the colour; the note about the bars after it stays tertiary.

The column rail prints each ledger's name once, as a heading that stays at the top of the list while that ledger's rows scroll, and each row prints only the column's own name. The full `ledger.column` name stays in the row's text for a screen reader and in its `title` for a hover. Rows are ordinary block flow with a 24 px minimum height: a long name or a long type wraps, the row grows, and nothing is cut short. A type that does not fit beside its name moves to its own line at the end of the row.

A browsed table's row has the `--tint-accent` ground, a hairline `--color-accent` start edge and its name at weight 600. Every row reserves that edge, so browsing moves nothing. Names use `--text-sm` and `--leading-sm`, not the former extra-small size. A native button and `aria-pressed` expose which table's columns are shown. There are no query-selection checkboxes or repetitive availability subtitles. The column rail offers the quoted SQL name and a separate copy action; browsing changes neither SQL nor its dependencies.

## An axis title and a column header take one form

`Article length, words`. **Sentence case, a comma, the unit in lower case, and
no full stop.**

- **The quantity, then the unit.** `Summary length, words` - never `Summary
 length (words)` and never `words`. A bracket reads as a footnote, and a label
 a reader meets before any of the numbers is not a footnote.
- **An axis title may not be a ledger column name.** `source words` is how the
 file spells `source_words_before_cap` and `source_words`. A term from a subsystem is
 not a term for a user (`CLAUDE.md` section 0b), and this is the rule two
 bullets above - no ledger column name on screen - applied to the label rather
 than to the cell.
- **It says what the heading says.** A chart that calls one quantity `Article
 length` in its heading and `source words` on its axis, on one screen, makes a
 reader work out that they are the same thing before they can read the chart.
- **A label that needs no unit is just the noun.** `Runs`, `Failed`, `Cut
 short`. The comma form is for a quantity whose number means nothing without
 the unit, and adding one where none is needed is noise.

Where each figure is read from is in
[../architecture/publishing/telemetry-series.md](../architecture/publishing/telemetry-series.md).

## A window's days take one of two names, and one day never needs a second

Every windowed sentence takes its day words from one helper,
`frontend/src/lib/console/span-words.ts`, so the 1-day window never prints
`1 days` and one edit moves every sentence. Reader chose the words on
2026-10-07.

- **The days on screen:** `these 7 days`, and `this one day` at one day. A
 sentence or a row label that opens on them is capitalised: `These 7 days`,
 `This one day`.
- **A bare count:** `7 days`, and `1 day` at one day - the days control's own
 words. A count over the window takes it and drops `these`: `on 5 of 7 days`,
 `on 1 of 1 day`.
- **No `the last 7 days`.** Every console window ends on the newest published
 day, which is not always today, so `the last` claims more than the page knows.
- **At one day, a sentence must not need a second day.** No range - one day is
 one date, never `2026-10-06 to 2026-10-06`. No order across days, no waiting for
 a later day, and no worst, middle, median, quietest or loudest day. Such a
 sentence is written whole for one day, in the same tense: `No day in these 7
 days published a summary` is `This one day did not publish a summary`, and
 `one tile a day, over these 7 days` is `one tile for this one day`.
- **The rule holds for a sentence that prints no day count.** A chart's label at
 one day says what it draws for that day - `one point for this one day`,
 `Stories folded into another in this one day` - a legend names one date, and a
 line that waits for a second day is not printed. The strip under a chart heads
 its one column alone and names no keys
 ([console-design/the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md#a-chart-with-a-shared-column-prints-every-series-together-in-a-fixed-strip)).
 Words that say `this one day` name the window, so they print only at the 1-day
 window. Reader ruled the words on 2026-10-07.

A sentence that counts something other than the window's days - runs, a rule's
own span, the days a record read - keeps its own count.

A record strip can have several selectable records on one date. Keep the
keys that move between feeds, sources or tiles, but do not describe them as
stepping through dates. A source retirement strip follows its own recorded
dates, not the window control: only a record with one date says `its one
recorded day`. The processor strip keeps the newest run's parts selectable
beside the day's tile, or names the first tile when the day has none.

At the one-day preset, panel titles say `for this one day` rather than `day
by day`, and the cost switch's daily choice says `This one day`. The stage
timing note says `Median time per item for this one day`: the median is over
items, not days.

## A section keeps the sentence that decides and loses the sentence that narrates

Every panel writes its own heading, intro, readout and empty state, and many
hands write many voices. One pass reads the whole surface and settles it against
`CLAUDE.md` section 0b.

- **A sentence that names a threshold, a denominator, a cost or an empty-state
 reason is kept.** Several of the console's decision rules are written nowhere
 else.
- **A sentence that says what the chart is, or argues for the shape it took, is
 cut.** The heading already names the subject, and the case against a rejected
 chart type belongs in the rejected-alternatives table on the page that rules
 it.
- **Prose cut from the page goes into the chart's accessible description**, so a
 screen-reader user is never left with less than a sighted one.

Three habits are what that pass catches, and they are the ones to check in any
new section.

- **One name for one span.** Four phrasings for one window, and the same
 instruction written two ways, is what a page reads like when nobody has done
 this pass. The two names a window's days may take are in the section above.
- **One name for one control.** A name taken from a component outlives the
 component: `Failure rate against volume` went on naming a component that no
 longer existed.
- **A number says what it is out of, on the same line.** `prompt reused 51%` is
 a share of prompt tokens, so it reads `prompt tokens reused`. That is the one
 clause of section 0b a reviewer can check mechanically, which is why it
 catches what the others miss.

**Say it once per screen.** A fact stated twice on one screen reads as two
facts - two sections both explaining that they follow the window rather than a
pan, or a date span printed under the heading that already printed it.
The [model-card rules](console-design/what-the-quality-and-source-panels-draw.md#retained-measures-are-cards-and-the-rows-are-one-control-away)
apply this to shared chart instructions and settings history while keeping
each card's missing-data qualifications beside its reading. Cards keep settings
history; scorer changes stay with the faithfulness plot. Retired diagnostics
leave the declarations, readers and queries rather than remaining hidden.

**At a glance is two named counts, not a narrated comparison.** Keep the
headline metric first and the dated bars second. Both cards use the ordinary
measurement ink and equal visual weight under an unboxed heading. Each card
already names its series, so its readout has no colour key: date, measure and
exact count share one wrapping row below the plot. The tooltip keeps the same
named reading, and grouped hover/click-to-pin selection synchronizes across
sibling publishing panels via `createDaySelection`. Do not restore the sentence
explaining that articles and visuals cover the same days; the common axis and
window already say that.

## Console Design Pattern Catalog

Every Console route and panel reuses the seven shared architectural and UI
pattern families below instead of rebuilding local copies of queries, chrome,
loading indicators, controls, or chart readouts. Detailed rules live in each
linked subsystem document.

| Pattern | Owning modules | Reusable contract | Detailed reference |
| --- | --- | --- | --- |
| **Query Door & Cache** | `frontend/src/lib/console/queries/window.ts` (`panelHandoff` memoization), `frontend/src/lib/data/page-keeper.ts` (schema cache), `frontend/src/lib/data/fetched-bytes.ts` (`cache: 'default'` on versioned `.parquet`), `frontend/src/lib/console/coalesce-ledger-queries.ts` (`coalesceLedgerQueries`), `frontend/src/lib/components/PanelGroup.svelte` (`IntersectionObserver` lazy groups), `frontend/src/lib/console/operations/operation-reads.svelte.ts` (active-tab-only reads) | Bounded column-explicit ledger scans, shared column-union coalescing, lazy below-the-fold mounting, and active-tab-only fetching with in-memory reuse across route navigation. | [how-the-query-door-answers-a-panel.md](../architecture/publishing/how-the-query-door-answers-a-panel.md), [how-a-console-chart-gets-its-data.md](console-design/how-a-console-chart-gets-its-data.md) |
| **Unified Shell & Compact Mobile Chrome (Option A1)** | `frontend/src/routes/console/+layout.svelte`, `frontend/src/lib/components/ConsoleRouteFrame.svelte`, `frontend/src/lib/components/Panel.svelte`, `frontend/src/lib/components/RouteTabs.svelte`, `frontend/src/lib/components/ConsoleNav.svelte`, `frontend/src/lib/console/track-active-section.ts`, `frontend/src/lib/components/ConsoleRouteSheet.svelte`, `frontend/src/lib/components/ConsoleWindowPopover.svelte` | Single-row opaque sticky bar (`52px` desktop, `48px` mobile `<640px`), collapsible Bottom-Ghost desktop rail with click-locked scroll-spy (`>=1024px`), thumb-zone `[Route v]` bottom sheet (`<1024px`), `[<N>D v]` floating window popover (`<640px`), zero-clip 4- and 5-tab mobile fit that wraps long labels, full-path `/console/operations/<tab>/` links, inline mobile panel headers, and `<noscript>` native fallback. | [what-sits-above-every-console-route.md](../architecture/publishing/what-sits-above-every-console-route.md), [ui-shell.md](ui-shell.md) |
| **`HorizonBeam`** | `frontend/src/lib/components/HorizonBeam.svelte`, wired in `Panel.svelte` (`loading` prop and `state="loading"`), `Reserved.svelte` (standalone waits with double-beam suppression), `GardenerActivity.svelte` (continuous partial-pack wait), and `console/+layout.svelte` (sticky topbar `2px` bottom edge) | Pure GPU-composited `@keyframes horizon-sweep` (`translate3d`) feathered wordmark-gradient beam, `120ms` appearance debounce, `180ms` opacity fade-out, `0px` layout shift, and calm full-width static bar under `prefers-reduced-motion: reduce`. | [how-a-console-chart-gets-its-data.md](console-design/how-a-console-chart-gets-its-data.md#6-a-panel-degrades-it-never-white-screens), [design-system.md](design-system.md#stonegroove-horizonbeam-and-steadyslot) |
| **`SteadySlot`** | `.steady-slot` / `data-steady-slot` in `frontend/src/styles/app.css`, paired with `lockReadoutHeight` in `frontend/src/lib/charts/lock-readout-height.ts` | Fixed-height (`1.5rem`) reservation for dynamic pin chips, partial-load status counters (`GardenerActivity`), headline metrics, and high-water locked chart readouts so hovering, pinning, or settling produces `0px` vertical shift. | [design-system.md](design-system.md#stonegroove-horizonbeam-and-steadyslot), [the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md#shared-console-utilities) |
| **`StoneGroove`** | `frontend/src/lib/components/SlidingGroove.svelte`, tokens in `frontend/scripts/build-frame-css.mjs`, used by `WindowControl.svelte` and `CorpusRunsPanel.svelte` | Calm warm neutral recessed stone (light `#e2dfd6` / white thumb) and obsidian (dark `#11110f` / matte graphite thumb) capsule radio groove with one GPU-composited `translate3d` sliding thumb, high-contrast ink, and zero blue chroma. | [design-system.md](design-system.md#stonegroove-horizonbeam-and-steadyslot) |
| **Console Typography, Elevation & Iconography** | `frontend/src/lib/console/console-style.ts`, `frontend/scripts/build-frame-css.mjs`, `BackToTop.svelte`, `ThemeToggle.svelte`, `PinChip.svelte`, `HeadlineMetric.svelte`, `frontend/src/lib/icons/generated.ts` | Dedicated `--font-wordmark` (Inter 300), monotonic Inter 400 H1-H4 scale (`1.75 / 1.25 / 1.0625 / 0.9375rem`), light/dark panel elevation, neutral circular `BackToTop`, Sun/Moon `ThemeToggle`, `pipelines` / `hardware` / `activity` / `zap` / `layers` / `council` / `gardener-compact` icons, outline pillbox `PinChip`, and vibrant green/red `HeadlineMetric` `%` pills only. | [design-system.md](design-system.md#design-tokens) |
| **Shared Chart & Inspection Kit** | `projectRunDaySeries`, `createDaySelection`, `PinChip.svelte`, `HeadlineMetric.svelte`, `computeDayDelta`, `roundBarTopPath`, `ChartCrosshair.svelte`, `ChartMethod.svelte`, `explain-popover.ts`, `ChartTooltip.svelte`, `ShareMeter.svelte` | Per-run or UTC-daily series projection, synchronized hover/pin/step selection, `6px` clamped rounded stacked bar tops, vertical-only crosshair + green `--console-selected` band, one shared circled `(i)` methodology control that takes the wordmark gradient on hover, focus or open, and the floating light-stone circular knob on the 6-stop `THERMAL_STRIP`. | [the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md#shared-console-utilities), [what-operations-draws.md](../architecture/publishing/what-operations-draws.md) |

## Shared Console utilities

The complete per-chart utility table and drawing rules live in
[console-design/the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md#shared-console-utilities).

**Long routes expose their questions in the rail.** Named `panel_groups` in
`config/console/<route>.json` supply the left-rail links and the matching
`PanelGroup` headings and anchors. Pipelines groups publishing, time and digest
output; Summaries groups model spend and summary quality. Judgement and the Data
explorer each keep one untitled group, because a heading over a single panel
repeats its title and adds a rail link to nowhere new. Hardware retains its
groups. Operations and Voices keep untitled groups, because their tabs already
name each view.
Keep panel order, ids, readings and judged membership unchanged. The Data
explorer is one workbench, not a stack of independent panels to split up.
The same group links remain available inside the `<1024px` bottom sheet and its
no-script `<details>` fallback.

## Design rationale

**Measured time and run trends use monotone-X joins.** The curve passes through
each measured point without inventing peaks or dips between neighbours. Two
points or a flat stretch may still look straight. This changes how the line is
drawn, not what was measured: marks, readouts, and gaps stay where they were.
Held steps, dotted step guides, points-only marks, and reference lines keep
their shapes. A spread band's edges use the same curve as the trace inside it,
so a band never changes a line's shape.

The console needs evidence in its first viewport, not a second header above
every route. Labelled rail navigation and a compact factual band leave room for
the route's first comparison. A narrow native menu keeps the same links and
group anchors without shrinking chart text. These are visual changes, not chart
cuts, page moves or changes to what a reading means.

The console and digest drawing share one number formatter, so the same quantity
does not acquire different separators or precision on different pages. The
formatter's settings have one maintainer in `config/idhazh.json`; the Data explorer
keeps engine values unchanged because operators need to read those values as
written.

**Two names for a window's days, not one.** One name everywhere was the fewest
words to keep, and it breaks a count: `on 1 of this one day`. The bare count is
the days control's own words, so the second name adds no new kind of words to the
page. A name per sentence was what the console had before, and at the 1-day
window it printed `these 1 days`, `over the last 1 days` and `the 1 days ending
there` from templates of their own on every route. Reader ruled the words on
2026-10-07.

**A line about days one instrument covered alone names its days, and Hardware's
claims no score.** A count was the shorter line, and beside the started line it
reads as a second set of days: `on 2 of 90 days` under `3 days had a run but no
quality figures`. A name says where to look. Hardware could learn which days
were scored from the score record it already reads for its change markers, but
it draws no quality figure, so the claim would buy one clause at the price of
that record's read states, its lost days and a second sentence for a day with
neither. The line says where the speed figures came from, which is what the page
draws. Reader and Jony chose the words and Fowler ruled the score claim out, on
2026-10-07. Hardware's line names a day where no run had the server's own
counters, not where no run was formed: a run of article rows alone has none, and
counted as one that had them it hid the very day the line exists to name. Fowler
ruled that the same day. A run the counters refuse is judged by the same cells,
read from its own machine records. The other way was to leave out every day
whose only run was refused. That would hide a day the line exists to name, since
a refused run of article rows alone holds no server cell, and the started line
and the measurement-off line would still say nothing was written down on a day
it was written down twice. Fowler ruled that on 2026-10-08.

**Hardware's first line keeps every run as its count.** Every panel below draws
from all the runs the page read, so the first number is all of them, and the
claim about the server's own counters is the second number, in the same sentence
as the count it is out of. A first line that counted only the runs with those
counters would not say how many runs the panels under it drew. Fowler ruled the
two numbers, and Reader and Jony chose the words, on 2026-10-07.

**A lost change marker is said on the chart that lost it.** Hardware uses the
score record for nothing but the change markers on two charts, which sit in two
groups far below the page's first line, so a note at the top would explain a
gap the reader cannot yet see. Each chart says it where the rule would be. Jony
chose the place on 2026-10-07.

**One classification of a column's type.** The table, the chart and the colours
each read type names with lists of their own, and they disagreed about the same
column: the chart drew no date chart for a `timestamp_ns` and counted a list of
decimals as a number, and the table printed a `hugeint` as text. One function now
decides, and each reader keeps only what it does with a family, so a type the
engine adds is taught to the page once.

**A colour per type family.** The operator writes the next question from the
column rail, and one ledger can list more than a hundred columns. A colour per
family finds the
numbers or the times without reading every type. Text and numbers reuse the
editor's two colours, so the page has one colour for one kind of value. Time and
true/false needed hues of their own: the other palette colours sit too close to
the accent, which is the console's link colour, and the confidence hues carry a
verdict that a type does not. Only four hues fit clear of both, so a list, a
struct and an unknown type stay tertiary; the brackets in `varchar[]` already
mark a list. Every type colour reads at least 4.5:1 on the surface in both
themes, the level normal text needs, and `frontend/tests/tokens.spec.ts`
recomputes it.

**No fixed row height in the column rail.** The rail is a scroll box of fixed
height. While its rows were a grid inside that box, each row stayed at its 24 px
minimum and never grew to its content, because a grid only shares out free
space and a full scroll box has none. A name that wrapped then printed over the
rows below it. Block flow sizes each row to its content.

**One heading per ledger instead of a prefix on every row.** In the 224 px rail
a name gets about 13 characters of the data font a line, and every item-health
column starts with the 12-character `item-health.`. Printed on every row, the
prefix filled each row's first line with the same text; cut with an ellipsis,
the name would lose the end that tells two columns apart. The heading says the
ledger once, and wrapping keeps every character on screen.

**The browsed table.** SQL owns query dependencies, so a checkbox would falsely
suggest that browsing selects query inputs. The existing accent tint marks
only the table whose columns are shown. Its hairline is reserved on every
row and its larger name uses the existing type scale. `--color-mark` still
means a filter match, not browsing state. Local filenames use secondary text
and stay separate from the safe SQL alias.

**No opacity on an unpublished ledger.** Opacity 0.72 put the second line of an
unpublished ledger at 3.08:1 in dark and 2.90:1 in light, under the 4.5:1 that
normal text needs. One text colour step keeps the row quieter and readable.

## See also

- [design-system.md](design-system.md) - the tokens, ramps, motion set and sufficiency gate this page draws on.
- [console-design/the-rules-every-console-chart-obeys.md](console-design/the-rules-every-console-chart-obeys.md) - the thirteen rules, the ranked list, the date axis and the readout strip.
- [console-design/the-mark-shapes-a-panel-may-reach-for.md](console-design/the-mark-shapes-a-panel-may-reach-for.md) - the named shapes and what each cannot say.
- [console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md](console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md) - the Hardware route and the run timeline.
- [console-design/what-the-quality-and-source-panels-draw.md](console-design/what-the-quality-and-source-panels-draw.md) - the model's own figures and the sources' health.
- [console-design/how-a-console-chart-gets-its-data.md](console-design/how-a-console-chart-gets-its-data.md) - the seven rules about a panel's bytes: design for every panel, ask for what you draw, one reader.
- [../architecture/publishing/console.md](../architecture/publishing/console.md) - what each console panel is, and where its data comes from.
- [../architecture/publishing/telemetry-series.md](../architecture/publishing/telemetry-series.md) - the published projection and the grain of every figure.
- [config/appearance.md](config/appearance.md) - the knobs these rules read.
- [../reference/pipeline-cost.md](../reference/pipeline-cost.md) - the instrument log the console never quotes from.
- [../../CLAUDE.md](../../CLAUDE.md) - section 0b (voice) and Guardrail #10 (every number carries its conditions).
