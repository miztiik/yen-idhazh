# Who supplied the day, and which feeds failed

**Last Updated**: 2026-12-26

`/console/voices/` answers two questions in eight panels. The order, stable ids,
judged inventory and route thresholds live in `config/console/voices.json`.
The owning page reads the immutable console configuration; its server load
does not serialize another console configuration or an article ledger.

## What the sources supplied

1. **`top-voices` - Top voices over time.** The voices that supplied the most
   articles in the window, as count stacks with the largest at the bottom and
   everything else named in the reading under the chart. The count is of
   published articles, taken from the published editions at build time. The
   panel's refresh button rechecks one UTC day from the published site.
2. **`feed-health` - Feed health over time.** Feeds failing per run or day as a
   stack of failed and answered-with-nothing, larger group at the bottom, with a
   headline count of feeds failing for one UTC day and its change on the day
   before (fewer is better). A feed counts once per column by the worst thing it
   did; feeds that delivered, were refused by robots.txt or were rested are the
   not-failing share, as the feed record's own rules count them. It reads the
   feed record in the browser through the query door, with `feeds-failed`. Until
   that read answers, and without scripts, it draws columns the build counted
   from the same packed files.
3. **`source-health` - Source health and yield.** The source-health view,
   rebuilt at every publication, keeps reading, retirement and yield separate,
   and points to Data Explorer's `feed-health-state` for request-level detail.
   Every reading state appears, including states containing no sources (an empty
   `unavailable` aside). Held sources are named loudest-state first, with curated
   title, stable id, what is withheld, offers and publications. A shared-scale
   ranked yield list compares each source against the best source. The view's
   complete-day floor decides whether it prints counts or rates; source-owned
   failures are never subtracted from both denominator and numerator.
4. **`feeds-failed` - Feeds and articles that failed.** The feed record from
   `feedReadsQuery` (no job files feed reads now) and native `feedsFailedQuery`
   meet in two tile rows per source: feed above article. Filled means failure, outlined means recorded without a
   failure, and dashed means no evidence-bearing ask was recorded. A feed that
   answered with no entries failed; robots refusal and resting are not failed
   asks. Article failures are client errors, rate limits, server errors and
   network errors. The readout retains outcome, code words, HTTP status, source
   form, tier and each code/status count out of recorded fetches. The selected
   comparison span ends no later than the last observed feed ask, even if the
   article ledger extends farther. Only UTC dates with both a feed ask and an
   article fetch enter the failure comparison. Between the first and last such
   date, gaps are dashed, never counted as clean. A separate bounded read of
   the newer selected dates names the latest actual article fetch awaiting a
   feed read; the index alone cannot establish that an article was fetched.
   Feed-only counts still use the packed feed window, not the article sample.
   Sources failing in either row rank by failed days, with failed and observed
   clean sources counted in the tail. When the article answer is unavailable or
   empty, **Feed failures** uses the packed feed record alone. Until the browser
   has read that record, and without scripts, it shows the list the build made
   for the default window. It ends on the newest packed feed day, no later than
   the newest published day. Each feed has one settled result per run; each
   UTC day with at least one failure counts once. The ranking shows failed days
   out of days with a recorded read, failed reads out of recorded reads, and the
   last failing day with its observed reasons. Equal failed-day counts sort by
   feed ID. The first three failing feeds are visible (`feed_preview_rows` in
   `config/console/voices.json`); the disclosure shows the full remainder, its
   failed-read count and any ties at the cutoff. Non-failing feeds are never
   named in this view. The window and coverage note distinguish a record with
   no failures from no recorded reads, an unpacked or unreadable record, and
   partial evidence.
5. **`fetch-time` - Where a fetch spent its time.** Native `fetchTimeQuery`
   ranks sources by mean whole `fetch_ms`. Rows without a whole or robots clock
   cannot support this comparison. Robots, previous attempts/retries, connecting,
   waiting for headers and the remaining fetch time split the whole only when
   **every row in that source's mean** has the required clocks. A partial
   population cannot supply parts of a different population's mean. The
   producer's first-attempt retry count and retry time are recorded zeroes.
   Null is an untaken reading, never zero. Headers exclude handshake time and
   body download; retry time precedes the winning attempt. The residual is
   derived only from a complete, non-overlapping reading. If its parts exceed
   the whole, the breakdown is refused, not clamped. The whole can remain useful
   with an explicitly unknown split. The retry-count statement requires recorded
   retry evidence, not an empty list.
6. **`retiring` - Source retirement evidence.** The view's target
   bars (against the former threshold), recorded daily squares, evidence floors,
   unjudged rows and dwell area remain. The producer counted
   `days_under_the_mark` and named `retires_on`; the browser does not make a
   second retirement decision, and nothing retires a source by this panel: it
   says `This record does not retire sources for the current planner.`, and an
   `auto_retire` of false adds `This run did not retire sources based on yield.`
   Rows below either evidence floor retain their squares and counts but acquire
   no countdown. Empty and missing view readings have different sentences.

## What the ranking did

7. **`ranking-discount` - Feed ranking discounts.** This is the source-health
   view's reliability, not an item ledger substitute: a refused article may have
   supplied no item row. The ranked value is `1 - reliability`, heaviest
   discount first, with most article checks breaking ties. The rule is
   `1 - reliability_floor`, "the most the ranking takes." Only discounted feeds
   with article checks get bars. Measured full-weight feeds and unmeasured
   default-full-weight feeds are separately counted in the tail. The panel names
   the publication's run and the reliability span.
8. **`why-chosen` - Why the newest day's articles were chosen.** Native
   `whyChosenQuery` supplies each item's own newest **numeric-suffix run** on
   the newest recorded day. Authority, recency, lens, watchlist and carriage,
   in that order, must sum to `selection_score` within `0.000001`. Authority
   already includes tier, feed weight and reliability: these remain readout
   factors, not extra stacked parts. A short or unrecorded candidate population
   cannot establish the configured twentieth authority-only threshold.
   The drawn, complete, hidden and incomplete candidate counts are separate.
   Unknown newest-day identities also prevent a claim about the bonuses' effect.
   Recorded zero parts remain readable as zeroes without a filled bar. An
   incomplete score is not an empty ledger.

## The route's read and its four nothings

The four declared queries are imported from `queries/voices.ts`, with no second
column declaration. The article record is the consented `item-health` ledger:
the site stages its compact files, the Gardener packs the archive, and Live
telemetry publishes the provisional tail. The feed record is the consented
`feed-health` ledger's packed files; its query always asks the widest window
preset, so a window change redraws from rows already held. Reach and slices use
the shared
[packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff).
The fetch timing and newest-day choice use article ledger reach. The
failure panel asks the same live-consented article query for at most two
disjoint preset-bounded spans, so a later article day neither rolls the paired
comparison off the feed record nor makes the query read an unrelated gap.
Newest-day choice does not follow the selected window.

The route owns one pending standing and one delayed shimmer. Native bodies are
value- and date-free in the built document. Loading reserves an axis frame
without fictitious bars; settled record frames use the shared words:
"Nothing recorded," "Not published yet" and "Did not arrive." A successful empty
record is not a publication absence or a failed request.

Changing the preset asks that range. Full telemetry refresh starts a fresh read
session at the same preset and reads the feed record again; it does not refresh
source decisions. Retry re-asks failed slices and retains successful answers.
The shared disclosure names only served spans and the live snapshot time;
at the panel, lost days, failed reads and files set aside stay distinct from
quiet observations.

The census, retirement and ranking-factor surfaces remain fully build-time,
because their source view is not published as a browser ledger. All three
explicitly name their fixed run/span rather than implying the window control
recomputes a private decision. Every panel declines a model-change rule with
its own name and reason: permissions, outcomes, ranking, rule distance, one
day's choice are not a model trend.

Pure modules under `src/lib/console/voices/` own the reductions. The Svelte
components draw their geometry and readouts. Native tests build independent
Parquet roots. The private builder reads the real census and feed inputs and
stages only the published ledgers named by the production copy rule before Vite.
Its preview serves the actual packed files without a route interception. Neither
replaces engine answers or rewrites the shared canary's exact failure counts.

The same private publication builder exercises empty and absent source censuses
and feed records on the real route. Compiled component tests are additional
checks, not substitutes for those built-route states.

## Design rationale

The watchlist catch-day panel and its dedicated query are permanently absent,
without a hidden or relocated replacement. Distinct caught addresses, hit dates
and front-page counts are no longer displayed. The retained selection-score
panel still includes the watchlist bonus, which answers a different question
and does not replace those counts. Watchlist configuration, producer fields,
historical rows and private-reader column compatibility remain unchanged.

The feed-only preview shows the most persistent failures without making an
operator scan healthy or unasked feeds. Counting days rather than reads keeps
several runs on one UTC day from outranking repeated failures on more days.
The shorter preview no longer shows one tile per feed day or a latest result.
The full failure list remains one disclosure away. The route journey checks the
actual scriptless preview, and the logic spec checks its denominators, cutoff
ties and recording states. A clean feed with a failed article still belongs in
the combined chart, whose common axis can end before the feed record.

The shared ownership sweep and readout helper wait for the actual native route
state to settle before scanning. All selectors and positive arrival assertions
remain. Routes without a native state keep the existing chart-host wait.
The bounded private publication builder uses the production ledger copy rule
before compilation. The private source census remains a build-time input, never
a browser ledger. The feed record reaches the browser as the packed files the
site already publishes
([why](what-the-voices-tabs-draw.md#design-rationale)). Quiet, missing and lost
states still reach the real producer and engine; no synthetic answer supplies
them.

The native state driver compiles one private page per browser test. Its four
states change actual published indexes, with the preview holding and releasing
real HTTP requests for loading. Each standalone quiet or missing test still
builds its own private census and feed inputs. The shared four-state sweep
therefore checks all its assertions without four compilations in one timeout.
The Voices private build compiles only the Voices route from its fixed named
inputs, not the unrelated Judgement and Data explorer pages. Those routes keep
their existing builder inputs when their own tests call it.
The private Voices correctness build omits JavaScript and CSS minification;
the integrated production build still uses its normal minification. Both
compile the same route and native readers, with unchanged timeout ceilings.
State fixture directories use short worker-owned paths rather than test titles.
Native route fixtures prepare and close their private build at worker scope,
under the existing 150-second limit. The route's view and readout assertions
then use the existing test timeout for their own browser work.

## See also

- [console.md](console.md): console route questions.
- [what-the-voices-tabs-draw.md](what-the-voices-tabs-draw.md): the Classification tab beside this page.
- [console-truncation.md](console-truncation.md): original-length/cap geometry.
- [../sources/health.md](../sources/health.md): what the saved feed rows and the source-health view say.
- [../../concepts/console-design/what-the-quality-and-source-panels-draw.md](../../concepts/console-design/what-the-quality-and-source-panels-draw.md): source/readout doctrine.
