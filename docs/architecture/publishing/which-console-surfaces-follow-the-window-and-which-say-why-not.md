# Which console surfaces follow the window, and which say why not

**Last Updated**: 2026-12-26

One control at the top of the console sets the span for the whole page. This page
is the control, and the list of every surface that does not simply follow it -
which is the question asked far more often than how the control is drawn.

Which panel sits on which route is [console.md](console.md). The toolbar names
the requested span, not a source range. Labelled route navigation occupies a separate left rail or narrow menu;
the shell it stands in is
[what-sits-above-every-console-route.md](what-sits-above-every-console-route.md).

## One window governs the page

The window belongs to the page, not to a chart engine. The control is a set of
radio buttons carrying `console.window_presets` - five spans, all five on the
page at once, so the cost of the wide one is readable without opening a menu. A
slider was rejected for the same reason: every span is a different number of
month files to fetch, and the spans between these five cannot be told apart once
drawn. The narrowest is one day, the cheapest read the console can do.

The initial span is `console.default_window_days`. The labelled radio group
supports pointer and keyboard selection with visible focus. There is no shared
pan or multiplicative zoom control. Its former knobs have no live reader and
are removed; [appearance configuration](../../concepts/config/appearance.md#console-surface)
owns the retained span bounds.

**Chart axes end at their own source's available data, not the current day or
another chart's endpoint.** `windowFromDates` bounds published charts to the
published dates in their payload. Packed visual-attempt charts use their
attempt dates.
Internal missing days remain gaps. An empty source invents no date.
Build-time loading still uses `windowDay()` in
`frontend/src/lib/server/window-day.ts` to bound the read to the site's newest
published day. A route reads the widest configured window and no day before it
([how-the-query-door-answers-a-panel.md](how-the-query-door-answers-a-panel.md#how-far-a-ledger-reaches)).
The no-publication fallback supplies an internal empty frame, never a measured
axis or source date.

**The route distinguishes a quiet answer from an absent record.** Published
ledger panels share the pending, quiet, missing and failed states. A reach that
did not arrive supplies no data date. Private build-time panels retain their
record notes and do not acquire a public reader just because the engine leaves.

Three rules keep the control honest and all three are in the contract, so a bad
config fails the build rather than the page:

- `default_window_days` is a member of `window_presets`, or the page opens on a
 window with every button unchecked.
- The presets are ascending and distinct.
- Every preset sits between `min_window_days` and `max_window_days`.

### Published-ledger panels anchor the window on the returned record

Pipelines, Summaries, Voices and Hardware use declared native queries. Where
records are joined, their common endpoint is the oldest available `through`
among the required ledgers. Each query clamps its first day to its own
ledger's first day. Neither the browser clock nor the build clock supplies a
data day. A reach that did not arrive supplies no day at all.

The [source disclosure](what-sits-above-every-console-route.md#run-completion-and-record-reach-are-different-dates)
names the actual packed or published dates once per source span. A first frame
with no record prints no data date. Published counts retain their newer
endpoint when packing lags; a local note remains when a different window
changes the meaning of a comparison.

**Mixed routes name both scopes.** Pipelines keeps its run health, published
counts, site cost and chart counts on the
published-day window, even while native reads are pending or lag behind it.
The removed extraction panel supplies neither a private share nor native
extraction or flag queries. Settings markers follow the evidence they annotate.
The private visual-attempt view instead ends on its own newest attempt day and
prints that span beside its charts. It does not extend an axis to the newest
published day when no attempt data reaches it. The panel names the attempt span
only when it differs from the published charts' span.

Summaries dates its private cards and daily figures from their build-time
article and score record coverage. Bounded publication dates retain the shared
published-day window without reading retired reason or confidence aggregates,
so a newer publication cannot hide older measured cards.
Native panels retain the common record endpoint,
their own first-day clamp and any declared widest-span comparison. The source
disclosure distinguishes card and native reach; a panel with different
coverage says why. Fixed-run panels
name the run they draw rather than echoing a calendar range. Neither
an empty private window nor an unavailable native read moves either clock.
Successful native reads add no standing summary. Quiet, missing and failed
standings still name their native scope. Lost-day and unread-file notes remain
visible beside the affected readings.

Summaries' grouping and Top stories requests each use the later of the newest
published digest date included in the site and their own shared-reader reach
(`story-clusters` for Digest grouping; the latest of `selection-runs` and
`selected-top-stories` for Top stories). A new accepted day can arrive without a
rebuild. Once the mounted view knows a later date, an unavailable recent source
leaves a gap instead of moving the selected window back. Each plot keeps the
requested dates even when only some have observations.

Moved timing panels keep their original endpoint groups. Summaries' `item-cost`
uses item-health alone, independently of its other native panels' common
item-health/evaluation endpoint. Pipelines' `write-cost` retains that common
item-health/evaluation endpoint, independently of ordinary Pipelines readings.
Both clamp their first day to item-health's own first day. They name their
actual UTC bounds beside the panel if the bounds differ. A lagging evaluation ledger therefore dates
write-cost earlier without backshifting either route or changing item-cost.
Recording-start notes use the ledger's actual first day, not the selected
slice's first day; narrowing a preset does not claim that earlier records vanished.

Pipelines' `tail-trend` uses item-health alone, shared with the timeline and
slowest ranking but using the selected preset rather than a newest-day snapshot.
Unused host and dispatch-count records cannot backdate article-only readings.
The additional daily shard-rate comparison also follows that item-health window.
The tail's settings markers cover the full selected preset at its own
endpoint. Its selected-window label belongs to the persistent state frame,
so waiting, quiet and unavailable records still name the chosen span without
inventing dates.

[Hardware](console-machine.md#the-publication-boundary) keeps one requested UTC
calendar across Runners, CPU/RAM Use and Model performance. Each tab reads
only its mounted comparisons. Missing or older evidence does not move its
calendar. The widest host read stabilizes L3 identities and the separate
fixed item history supports run token warnings regardless of the preset.

The Summaries load carries the article and score readers' existing typed
coverage into the private cards. Empty cards are quiet only when both records
cover the complete selected window without lost days or unread files; otherwise
the evidence is unavailable. A missing reading never establishes no model work.
Older route payloads without this additive coverage metadata also leave an
empty card window unavailable; they do not supply a fabricated record read.
This route metadata is not another persisted telemetry payload or data export.

The toolbar line uses only the requested preset, so no resolved answer can
resize it. A loading panel reserves its own space without claiming a date.

### Build-time window space and control behavior

**A preset requests up to N days of each source.** Axes keep missing dates
inside that source's selected span, without padding before its first available
date or after its endpoint. The source dates say what was actually available;
an empty calendar after the record ends is not evidence that no work happened.

**Changing the preset asks only for its declared native window.** The shared
query reader owns indexes, files and reuse; no panel rebuilds a public-month URL
or downloads the retired telemetry mirror. The control shows a busy state while
its answer is pending. Private build-time values already in the page are selected
without a fetch.

**The mounted layout owns one in-memory choice.** Direct entry, a new tab
and a full reload start at `console.default_window_days`, with no stored
preset. A choice made on Pipelines carries to Hardware through client
navigation while the layout stays mounted. Routes hand back control readiness
and state, not measured endpoints for the toolbar. Explorer presets share the
choice; explicit linked or custom UTC spans retain their precedence in the editor.
The representative console journey checks shared navigation; deterministic
window and query rules use lower-tier tests.

**A route click carries the span with no page load.** Each window source names
its owning route. The layout reads its getters only while that route is active:
an outgoing route's data can already have been replaced before its teardown.
The source-identity check in
[window-slot.ts](../../../frontend/src/lib/console/window-slot.ts) separately
prevents the outgoing teardown from clearing its replacement.

**If a native read fails, it is not an empty measurement.** Retrying re-asks only
unsuccessful questions and preserves successful sibling answers. No failure
white-screens the console or becomes an interpolated measurement.
The [explicit refresh](what-sits-above-every-console-route.md#run-completion-and-record-reach-are-different-dates)
instead re-reads both successful and failed browser evidence with the same
selected preset.

## Every route has the control, including Hardware

A route without a control prints a sentence naming its fixed span instead, on the
argument that a control which answers a click by changing nothing is worse than
an absent one. **What that costs is the question the console exists for:** an
operator who narrows Pipelines to 7 days to look at a bad afternoon loses the
span the moment he asks what the machine had been doing, and two charts on two
spans cannot be compared. Hardware is also the route whose numbers move most
between runs, so it is the one where "over how long" matters most.

**Hardware asks its ledgers in the browser, not a server counter facade.**
Its declarations distinguish selected-window, newest-day and widest-span
questions. The page carries configuration and words only. Native item, host and
recorded shard-count answers supply the arithmetic; unknown counts remain
unknown instead of being derived from the hosts that happened to answer.

**A newest-day question is a snapshot, not a selected-window aggregate.**
The Hardware memory panels are not newest-day queries: the newest measured
day is just the starting point for inspecting the selected window. The widest host population
supplies canonical full-identity palette slots and name qualifiers, so changing
the selected span cannot recolour or rename a machine.

Pipelines' run-wide slowest-article list is also a newest-run snapshot. It uses
the newest item-health day, like the timeline, and prints its evidence day.

Panel-specific rules live in [console-machine.md](console-machine.md), beside
the questions and missing-data meanings they protect. They do not require
another browser case per panel or preset.

**The token comparison draws selected runs but assesses a fixed history.**
Read/Written values still follow the preset. Their separate browser DuckDB
assessment uses the configured widest console span at the panel's original
three-family endpoint, clamped to item-health's first day. Narrowing or widening
the display cannot alter a run's assessment for the same source snapshot.
Unavailable older evidence remains unassessed; the reader never widens the
input to fill a baseline. The
[Hardware contract](console-machine.md#what-may-not-be-pooled) owns the exact
matching, prior-run rule and warning readout.

## The surfaces that do not simply follow the span

Each one says so on the page.

| Surface | Route | What it does | Why |
| --- | --- | --- | --- |
| `Source health and yield` | Voices | Draws the source-health view: one bar per complete day of the view's own axis, and reading and retirement as its publication left them | The publication built the view and the control cannot recompute it, so the panel says so in type and names its run. The axis is `collect.source_quality_dwell_days` long, and whether a yield is stated as a rate still needs `collect.source_yield_min_complete_days` complete days. |
| `Source retirement evidence` | Voices | Draws the same view's daily squares over `collect.source_quality_dwell_days` days and its countdown as that publication counted it | The countdown is a count over one view's own axis. Redrawing it over another span would print a number no publication computed, and the panel says nothing retires by it. |
| `Feed ranking discounts` | Voices | Reads the published factor, over the span it was measured on | The factor was measured over `collect.reliability_window_days` at the publication. Redrawing it over seven days would print a number no run ever computed. |
| `Minutes per visual` | Pipelines | Prints `The rule reads 14 days. Widen the window to see it.` under 14 days | The retirement rule is stated over 14 days. A median of the wrong span is the same figure with a different meaning and nothing on the page to say which one is being read. |
| Shard bars in `Article timings by recorded shard`, and `Longest article work in the latest recorded run` | Pipelines | Read the newest recorded run in item-health | The bars compare shards of one run, and the ranking uses that run's median work. Only the added daily rate comparison follows the preset. |
| `Lineage` and `Clusters on a day` | Judgement, Topics tab | Draw the days the committed tree view holds | The nightly run caps the view; the panels print the day the view ends on. [What the Topics tab draws](what-the-topics-tab-draws.md). |

The truncation and item-cost panels now derive their answers from declared
native queries over the selected window. Their old per-preset telemetry copies
are not a reason to retain an unused file reader or pan control.

[Operations](what-operations-draws.md) applies the top preset to both charts
on the same UTC interval. Council execution and Gardener write or work dates
are clipped to the interval, even when the underlying packed records describe
earlier dates. The file budget may shorten the daily evidence read, not the
visible calendar or the interval used by the monthly callout.

**A panel that honours the control need not declare `data-windowed`.**
Lower-tier query and render tests prove dates, denominators, gaps and snapshots
from real fixtures. Do not turn the route's surface inventory into a browser
matrix.

`What is failing, by stage` and `Where an item's time went` on Pipelines draw
exactly the window's days from their native queries. Each names its span in its
own accessible label. A day with nothing to draw keeps its
column, empty, and a window with nothing to draw prints one sentence in the
chart's room ([what-the-pipelines-route-draws.md](what-the-pipelines-route-draws.md#what-is-failing-by-stage)).
In the [daily time split](what-the-pipelines-route-draws.md#where-an-items-time-went),
each clock has its own measured coverage over those same days. A missing Work
stack does not hide a measured wait or elapsed mark.

[Parked queue wait by run](what-the-pipelines-route-draws.md#parked-queue-wait-by-run)
also follows the selected item-health window. Its columns are recorded runs,
not calendar days. Inspecting a historical run there does not change either
newest-run panel.

## The model-change markers read the window as well

Published-ledger panels receive settings-change markers from the shared band
and use their declared date window. The old build-time counter-note reader and
TypeScript settings comparison are absent. Keep the producer's settings
comparison and the recorded input meanings; deleting a dead frontend helper is
not permission to infer setup changes from a run id or discard historical rows.

## Native answers are not a prerendered telemetry seed

Pipelines, Summaries, Voices and Hardware ask the native query door for their
declared cells and dates. Their route documents contain no copy of those query
answers. Unused server readers and retired public-month mirrors do not survive
as fallback paths. Their removal deletes no native records.

The shared producer payload, private build-time panels and route-shell prerendering remain.
[console.md](console.md#rendering-direction) names the private boundary. Removing
ECharts does not authorize a no-prerender architecture or public copies of those
inputs. Each query and build-time read still names a fixed-size input under
`CLAUDE.md` Guardrail #12.

## Design rationale

**One preset can cover sources with different endpoints.** A newer published
count is not discarded because packing is behind. The shared source notes and
local comparison exceptions distinguish those spans, without an unqualified
page-wide date claim. Neither clock invents a data date, and an unavailable
source never borrows another source's date as a measured axis.

**The day packing has not reached gets one quiet line on the route, not a mark
on every panel.** Ruled on 2026-10-06 by Susan and Jony, with Reader on the
words, after one debate round in which each accepted the other's wording. A
mark on every date-axis panel is about 20 components in three drawing systems.
What the line leaves, said rather than implied: on bar and day-strip panels the
newest day looks like a day with nothing in it, and at the one-day window some
panels print a sentence that reads as quiet, for example
`Nothing was timed in this one day.` on Summaries, while the line above them
says that day is not packed yet. So waiting and quiet still look alike for one
day on those panels. The follow-up row that marks the unpacked days on bar and
strip panels, and gives every panel whose whole window is unpacked its own
sentence, closes it; until it lands, this entry is the record of the gap.

**The record's three bars stand on its newest row, not on the window's.** Ruled
on 2026-10-07 by Jony, with Reader on the words, after one debate round in which
Reader added the window to the note, because every windowed panel names its own
days. A window with no row used to draw the bars at zero while the record still
held what its newest earlier row counted. Three other pictures were refused: a
dash in place of each bar (the operator loses how far the record is from each
gate, an exact count the page already holds), the same bars in a muted fill (an
exact value made to look doubtful, and a second kind of target bar to say what a
date already says), and no bars at all (the empty state is the panel, and the
panel would change height with the window). So bars at zero mean one thing: the
record holds nothing, because it never held a row or because it emptied. The
note says the record `was started again` only where that row's own hold reason
says so; a row of zeros alone does not prove it.

**The failure mix and the item time split use the same declared calendar as their
readouts.** Neither trims the window to days that happen to hold readings.
Failure mix uses failed rows over recorded rows; a recorded clean day is zero,
while a day with no rows is unknown. Time split uses only complete, consistent
clock cohorts and names the missing or refused readings. Keeping those gaps
prevents a line from inventing a measurement on an unread day. These charts
do not infer planned or reached-stage populations from the rows that answered.

## See also

- [console.md](console.md) - which panel is on which route, and which question it answers.
- [what-sits-above-every-console-route.md](what-sits-above-every-console-route.md) - the strip and the band this control sits under.
- [what-the-pipelines-route-draws.md](what-the-pipelines-route-draws.md) - Pipelines questions and their native windows.
- [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md) - the three Voices surfaces in the table above.
- [telemetry-series.md](telemetry-series.md) - the monthly shards a widened window fetches.
- [retention.md](retention.md) - the prune that shortens the marker list.
