# Who supplied the day, and which feeds failed

**Last Updated**: 2026-12-26

The Voices and Ranking tabs answer two questions in eight panels.
`/console/voices/` says what the sources supplied and what failed.
`/console/voices/ranking/` says where each source stands and what the ranking did
with its articles. What the model said the articles are is its own tab
([what-the-classification-tab-draws.md](what-the-classification-tab-draws.md)).
Each tab is its own prerendered page, so a link or a reload
opens the same view, and only the open tab's panels mount and query. The order,
stable ids, judged inventory and route thresholds live in
`config/console/voices.json`. Each page reads the immutable console
configuration; its server load does not serialize another console configuration
or an article ledger.

## The Voices tab: what the sources supplied

1. **`top-voices` - Top voices.** Native `topVoicesQuery` reads published
   articles only (`outcome` is `ok`). The window's largest sources (`top_voices`
   in `config/console/voices.json`, at most the five segment fills) stack per run
   or UTC day, largest at the bottom; equal counts sort by source id. Every other
   source is counted in the key and not drawn. The headline is the top sources'
   share of all published articles, shown only where a slot holds
   `min_attempts_for_rate` of them. Slots, grain, pin and de-duplication are the
   [Classification tab](what-the-classification-tab-draws.md#one-article-per-slot)'s.
2. **`feed-health` - Feed health.** The same `feedHealthQuery` rows as Feed
   failures, stacked per run or UTC day with Top voices' grain and pin. Each
   feed counts once per slot by its worst read: failed, then answered with no
   entries, then answered with entries, then refused or rested. The first two
   are drawn and make the headline, `Feeds failing`; the other two are counted
   in the key. A slot with no recorded read shows `Not recorded`, not zero, and
   by day the current UTC day reads `So far` instead of a change, because later
   runs add to it. The build counts the default window, so a reader without
   scripts and a reader still loading see the same bars.
3. **`feeds-failed` - Feeds and articles that failed.** Native `feedHealthQuery`
   reads the planner's `feed-health-state` rows, one per feed per run, and
   native `feedsFailedQuery` reads the article fetches. They meet in two tile
   rows per source: feed above article. Filled means failure, outlined means
   recorded without a failure, and dashed means no evidence-bearing ask was
   recorded. A feed that answered with no entries failed; robots refusal and
   resting are not failed asks. A row with no outcome recorded no read (a feed
   carried forward, or a check cut short): it gives way to a read of the same
   feed in the same run, and otherwise counts as not asked. Article failures are
   client errors, rate limits, server errors and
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
   empty, or the document runs without scripts, **Feed failures** uses the
   packed feed record alone. It ends on the newest packed feed day, no later
   than the newest published day. Each feed has one settled result per run; each
   UTC day with at least one failure counts once. The ranking shows failed days
   out of days with a recorded read, failed reads out of recorded reads, and the
   last failing day with its observed reasons. Equal failed-day counts sort by
   feed ID. The ten feeds that failed on the most days (`feed_preview_rows` in
   `config/console/voices.json`) draw as a feed-by-day grid: filled red is a
   failed read, filled amber an answer with no entries, outlined an answer with
   entries, and a dash a feed refused, rested or not recorded. Each day is named
   by its worst read. A feed name opens its counts, and the day read lists the
   drawn feeds that failed. Without scripts the same feeds are a list. The
   disclosure shows the full remainder, its
   failed-read count and any ties at the cutoff. Non-failing feeds are never
   named in this view. The window and coverage note distinguish a record with
   no failures from no recorded reads, an unpacked or unreadable record, and
   partial evidence.
4. **`fetch-time` - Where a fetch spent its time.** Native `fetchTimeQuery`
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
## The Ranking tab: where the sources stand

5. **`source-health` - Source health and yield.** The source-health view,
   rebuilt at every publication, draws one bar per complete day of its axis
   (`collect.source_quality_dwell_days`), summed over every source: published at
   the bottom, lost to the source on top, any other unpublished offer between.
   The headline is published out of offered. Until the record reaches
   `collect.source_yield_min_complete_days` complete days the bars and the
   headline are counts, and no rate is stated. Under the chart, a key counts
   sources by saved reading state and, apart from it, the retired ones; every
   state appears, including states holding no sources (an empty `unavailable`
   aside). The help names the sources not answering, loudest state first, up to
   `console.source_rows`. The panel says which run saved the view and that the
   window control does not change it, and links Data Explorer's
   `feed-health-state` for request-level detail. Source-owned failures are never
   subtracted from the offers.
6. **`retiring` - Source retirement evidence.** The view's target
   bars (against the former threshold), recorded daily squares, evidence floors,
   unjudged rows and dwell area remain. The producer counted
   `days_under_the_mark` and named `retires_on`; the browser does not make a
   second retirement decision, and nothing retires a source by this panel: it
   says `This record does not retire sources for the current planner.`, and an
   `auto_retire` of false adds `This run did not retire sources based on yield.`
   Rows below either evidence floor retain their squares and counts but acquire
   no countdown. Empty and missing view readings have different sentences.

## The Ranking tab: what the ranking did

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

The declared queries are imported from `queries/voices.ts`, with no second
column declaration. The article record is the consented `item-health` ledger:
the site stages its compact files, the Gardener packs the archive, and Live
telemetry publishes the provisional tail. Reach and slices use the shared
[packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff).
The fetch timing and newest-day choice use article ledger reach. The
failure panel asks the same live-consented article query for at most two
disjoint preset-bounded spans, so a later article day neither rolls the paired
comparison off the feed record nor makes the query read an unrelated gap.
Newest-day choice does not follow the selected window.

The feed record is the consented `feed-health-state` ledger. The failure panel
asks it for the preview window and for the paired article span, and reads an
identical span once; Feed health uses the preview window's read. The build reads
the same query from the packed files only to draw the preview and the Feed
health counts, so no feed row is embedded in the page.

Each tab owns one pending standing and one delayed shimmer. Native bodies are
value- and date-free in the built document, except those two. Loading reserves
an axis frame
without fictitious bars; settled record frames use the shared words:
"Nothing recorded," "Not published yet" and "Did not arrive." A successful empty
record is not a publication absence or a failed request.

Changing the preset asks that range. Full telemetry refresh starts a fresh read
session at the same preset; it does not refresh the build-time source
decisions. Retry re-asks failed slices and retains successful answers.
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

The route is tabs rather than one page. One page put failing feeds below the
source census and mounted every panel at once. The tabs replace the group
headings and their rail links, as on Operations.

Top voices stacks counts, not shares: against every article of a day, five
sources would be a thin band on a 100% axis. It stacks the sources themselves,
because a share line per source would cross and hide which source is largest on a
day.

Feed health draws failing feeds over time because Feed failures shows which
feeds failed, not whether failures are growing. It counts feeds rather than
reads, so a day with more runs does not look worse.

The per-source cut plot, `Sources cut short most often`, is permanently removed
with its query and geometry. `Article inputs cut before summarizing` on
`/console/model/` already ranks the top five feeds by cut articles, day by day,
so the plot answered one question twice. Each source's shortest, middle and
longest article length go with it. What the cap costs stays on that panel, the
model table and the run squares ([console-truncation.md](console-truncation.md)).
The `item-health` columns it read are unchanged.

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
before compilation. The private source census stays a build-time input, never a
browser ledger. Quiet, missing and lost states still reach the real producer and
engine; no synthetic answer supplies them.

The failure panel reads the planner's `feed-health-state` record through the
query door rather than embedding rows in the page. Nothing writes the older
`feed-health` ledger now, so the panel built on it could only age, and the built
page carried 86,093 of its rows.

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
- [console-truncation.md](console-truncation.md): what the truncation cap costs.
- [../sources/health.md](../sources/health.md): what the saved feed rows and the source-health view say.
- [../../concepts/console-design/what-the-quality-and-source-panels-draw.md](../../concepts/console-design/what-the-quality-and-source-panels-draw.md): source/readout doctrine.
