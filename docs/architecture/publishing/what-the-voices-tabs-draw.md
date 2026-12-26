# What the Voices tabs draw

**Last Updated**: 2026-12-26

`/console/voices/` has two horizontal tabs under one window control. **Voices**
is the page of source and ranking panels, now opening with who supplied the most
articles and how many feeds failed. **Classification** draws what the model
assigned to the articles the site published, over the same UTC window.

## The tabs

| Path | Tab | Question | Reads |
| --- | --- | --- | --- |
| `/console/voices/` | Voices | Who supplied the day, which feeds failed, and how are feeds discounted? | [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md) |
| `/console/voices/classification/` | Classification | How were the published articles classified? | Item labels of the published editions, counted per UTC day and per run |

The tabs are clean full-path links drawn by `RouteTabs.svelte` through
`ConsoleRouteFrame.svelte`, never hashes or query strings, the same pattern as
[Operations](what-operations-draws.md). `voices-tabs.ts` is the one list of tabs
and paths. The window choice survives a tab change because the window slot lives
in the console layout.

## What Classification draws

Each chart has time on the x axis, so a trend is visible, and the same pinned
day or run follows the reader across every chart on the tab. Every stack puts
the largest share at the bottom of each bar; only sentiment keeps a fixed order,
Positive below Negative.

- **Categories** come first: one article kind per article.
- **Sentiment** keeps Positive below Negative.
- **Sections** name the top `section_rows` sections; the rest fold into Other.
- **Stances** use the model's own question from `config/taxonomy.json` as each
  heading. An (i) beside the heading says the heading is that question.
- **Tags** draw up to `tag_rows` bar timelines on one shared scale. Published
  editions carry no tags yet, so the live panel says so. "Show example tags"
  and "Show example positions" are explicit illustrative switches, labelled as
  not live data, and are off by default.

**What a chart leaves out is a legend row and a headline, never a bar.**
Unclassified articles dominate some days, so drawing them as a segment would
flatten the classes that matter. Each stack scales to the articles that carry a
class. The legend row names the left-out share with its count and a hollow
swatch, and the headline above the chart states the share the bars do cover
("Classified", "Placed in a section", "Took a position", "From the top voices")
with its change on the day before. The headline is always a share of one UTC
day, whatever grain the chart draws. The same rule covers sentiment (neutral or
unclassified), stances (not applicable or unclassified) and voices (all other
voices).

**One design option is still open** in a dashed strip at the top of the panel:
the headline above each chart, or the legend row alone. Choosing one makes it
the only one and removes the strip.

**The grain control reads `By run | By day`, smaller grain first and the default.**
Published editions record which run introduced an article but not a shard, so a
run is the smallest grain the data can show. From `RUN_GRAIN_COLLAPSE_DAYS`
(30) days the charts draw one summary per day, the control is disabled and says
so, exactly as the Operations and Model clustering charts do.

## What Voices adds

- **Top voices over time** plots the top `voice_rows` voices by article count in
  the window as count stacks. Lines and share lines are not drawn. A reader can
  recheck one selected UTC day from the published site, for that panel only,
  without reloading the page.
- **Feed health over time** stacks the feeds failing per run or day, with a
  headline count for one UTC day and its change on the day before. Its rows come
  from the query door, so the panel has its own refresh and show-query buttons
  and a beam sweeps its top edge while it loads. See the
  [Voices page](who-supplied-the-day-and-which-feeds-failed.md).

Both reuse the Classification plot, so pin, legend numbers on hover, grain and
the headline behave the same on every tab.

## How a tab gets its data

Each tab is its own prerendered route with its own server load, so a tab reads
and ships only what it draws.

- **Counts** come from `frontend/src/lib/server/classification-live.ts`, which
  reads each published edition once through `readDayWith` in the one payload
  module and counts it. The counts of a day are held by file path while its
  modified time and size are unchanged, so two routes in one build share one
  read and a development server still re-reads a day the pipeline rewrote.
- **Shaping** keeps only the fields a tab draws, and keeps run buckets only for
  the newest `RUN_GRAIN_COLLAPSE_DAYS - 1` days, because older run buckets can
  never be drawn.
- **The feed record** is read in the browser through the query door
  (`feedReadsQuery`, always the widest window preset, so a window change reads
  nothing new). The page ships only what the first paint needs: the feed chart's
  columns and the failure list for the default window. They stand until the read
  answers, and are all a reader without scripts gets.
- Charts below the first screen draw when the reader is within a screen of them
  (`revealNear` in `frontend/src/lib/reveal.ts`), holding a reserved frame until
  then.

The rail's "On this page" links are anchors, so they appear only on the page
that holds those groups. The Classification route lists none, as Operations
lists none. The top bar does not repeat the route name as a tab crumb.

## Knobs

`config/console/voices.json` `knobs`, each a positive whole number:
`section_rows` (6), `tag_rows` (6), `voice_rows` (5), and the chart heights in
pixels `classification_lead_height_px` (206), `classification_chart_height_px`
(172), `stance_chart_height_px` (128), `tag_chart_height_px` (76),
`voice_chart_height_px` (258) and `feed_chart_height_px` (200). The width a chart draws at before it is measured is the
shared console `chart_width`.

## Design rationale

**Sibling routes, not one `[[tab]]` route.** The Voices page is prerendered with
a server load and its own tests. A `[[tab]]` route would have moved it. Sibling
routes leave it where it is, add only the tab bar to it, and give each tab a load
of its own, which is what "query only the active view" asks for.

**Feed health stacks failures only.** The first drawing stacked all four
non-delivering outcomes. On the committed feed record eight feeds were refused by
robots.txt and eight were rested in nearly every run, so those two filled the
bottom of every bar and pushed the failures, the only part that moves, into thin
slices on top. The feed record counts neither as a failure, so both are the
not-failing share beside delivered feeds.

**The first Classification version carried far more than it drew.** Measured
2026-12-21 on a 12th Gen Intel Core i7-1265U, Windows 11, node v26, with the
processor at 100 percent from other processes, so the ratios carry and the
seconds do not. One document held 15.9 MB, of which 14.2 MB was raw feed-ledger
rows, and its load read 90 editions through `loadDay` (14 to 26 s). The same
counts through `readDayWith` took 3.6 to 6.4 s, and 0.2 s when held. Counts from
both reads were identical on all 90 days.

**A counts reader beside `loadDay`, inside the same module.** `payload.ts`
stays the one module that reads days; `readDayWith` exposes its private seam to a
caller that supplies its own projection and says it does not drop the vector
block. The logic spec holds the two paths to the same counts. The read still
costs a few seconds cold, because every edition is opened.

**The counts are of published articles, and the ledger holds more.** The
item-health ledger counts every item the model processed. On days checked it
matched the editions exactly on four days and held up to 79 percent more on
others (16 Dec: 848 items against 474 published). Reading the ledger through the
browser query door would put these charts on the same basis as the other Voices
panels and remove the build-time read, but sections and tags exist only in the
editions, so those two charts need either two new ledger columns or a second
basis on the same tab.

**Run grain collapses on the window, not the width.** `effectiveGrain` applies
the day-count half of the rule the Operations and Model charts use
(`RUN_GRAIN_COLLAPSE_DAYS`, one shared constant) and leaves out its slot-width
half. At the 14-day default on a phone the run bars are narrower than those
panels allow; a measured width would close that.

**The raw feed rows left the Voices page.** Measured 2026-12-26 on a 12th Gen
Intel Core i7-1265U, Windows 11, node v26, with other processes loading the
processor, so the ratios carry and the seconds do not. The published page held
14.08 MB (0.69 MB compressed), nearly all of it feed rows. With those rows read
through the query door the production build ships 1.15 MB (0.11 MB compressed),
about 50 KB of it the feed chart's columns. Reading them only in the browser left
the chart empty until the database engine had started, 18 to 35 s on the
development server against 14.8 s with the rows inline, so the build keeps the
columns for the first paint. In a preview of the production build the chart draws
at 1.4 s and the browser's own read replaces it at about 11 s. That time is the
engine, a 36 MB download and its start-up, which the other query-door panels on
this page already needed. A repeat visit fetched none of it from the network and
took as long, so on this machine start-up rather than download sets the time.

## See also

- [console.md](console.md): console route questions.
- [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md): the Voices tab.
- [what-operations-draws.md](what-operations-draws.md): the tab pattern these follow.
- [../../concepts/console-design/how-a-console-chart-gets-its-data.md](../../concepts/console-design/how-a-console-chart-gets-its-data.md): why a panel asks only for what it draws.
