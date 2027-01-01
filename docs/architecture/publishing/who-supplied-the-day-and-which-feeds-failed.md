# Who supplied the day, and which feeds failed

**Last Updated**: 2027-01-01

Voices separates published coverage from the work that supplied it. The main
tab shows Top publishers and Publisher breadth.
[Classification](what-the-classification-tab-draws.md) describes published
articles. Content Curation keeps the `/console/voices/ranking/` address and
explains what the planner read, rejected, and selected. It does not change
ranking or feed policy.
`config/console/voices.json` names the shared navigation inventory and the
number of leaders shown.

## Publishers

Both panels count published articles by the
[publisher](../contracts/publisher-identity.md) the planner recorded when it
selected them. The browser matches each publication in `item-health` to its
`selected-articles` row by run and address. Feeds of one publisher count as one
publisher, and today's source list never fills a missing name.

- **Top publishers** ranks each run or UTC day on its own, so the named
  publishers change from bar to bar. The key names them for the inspected bar
  and counts the rest together. A bar's height is their share of that run's or
  day's published articles, which is what the headline prints.
- **Publisher breadth** counts the different publishers in each UTC day. A
  triangle marks a day more than the configured standard deviations from the
  mean of the earlier counted days, up to `breadth_history_days` of them.
  Today is still filling, so it is not marked. The read reaches back that far
  before the window, so the first days shown can be compared. More publishers
  is the good direction, so a high day is marked green and a low day red.

The top publishers' share has the opposite direction: a rise paints red and a
fall green. Both directions are `polarity` entries in
`config/console/voices.json`.

A run or day where fewer than `publisher_identified_min_pct` of its articles
name a publisher is left blank rather than counted low. Names are nearly
complete from 9 December 2026; earlier days mostly are not.

## Source and article work

- **Feed status** counts distinct productive feeds with at least one entry,
  plus the last recorded resting and retired states in each run or UTC day.
  These are different observations, not mutually exclusive parts of a total.
  Every window uses one logarithmic count scale, explained in the panel's
  help. A missing observation is not a zero, and an open UTC day's counts
  show "So far" rather than a comparison against a closed day.
- **Feed check failures** counts each recorded failed logical check or valid
  empty check once, not carried rests or individual retries. The key reports
  the inspected slot. Outside the window's named leaders, reasons are grouped
  under Other reasons so the stack still reconciles to the count.
- **Feed recovery** matches a later actual check to an earlier saved rest
  deadline on the same endpoint. A return with entries, answer without
  entries, or failed check stays separate. **Why recovery checks failed**
  shows only failures after rest, by recorded cause, plus a short list of
  recent affected feeds. Resting feed hover describes just one feed and day.
  The next eligible UTC date is not a dispatched check or a retirement
  estimate. New retirements are saved planner decisions, not manual
  source-list removals. [Feed availability](../sources/feed-availability.md)
  owns which feed checks advance retirement; article failures do not.
- **Article request attempts** stacks dispatched requests by their HTTP or
  transport outcome, including retries, redirects and alternate profiles.
  Window leaders are named; remaining failures stay in Other request failures.
  A recovered failed request still counts as work, not as a final article
  failure. Historical totals without outcome summaries stay in Outcome not
  recorded, never in the successful or failed count.
- **Publisher request failures** divides failed requests by all requests for
  the same recorded publisher and period. Numerators and denominators are
  pooled across feeds before division, not averaged as percentages. Each share
  prints its failed count and request volume. Incomplete outcomes or window
  coverage withhold the percentage; a recorded zero-request period has no
  denominator. Publisher identity comes from the saved health row, with missing
  identity kept separate rather than guessed from today's source list.
  Request volume measures network work, not CPU use or avoidable compute.
  The producer writes these facts to
  [feed-health-state](../../reference/feed-planner-ledgers.md); compaction keeps
  the grouped outcomes without introducing a second per-request ledger.
- **Publication by feed** compares distinct address-days on closed
  UTC dates covered by both relevant ledgers. Publication on any attempt
  outranks a loss on that day. Source attribution uses the same rule as the
  publisher; competing reasons on one address are not counted twice. The
  searchable picker lists active source entries and excludes retirement
  recorded for their current endpoint. Resting feeds stay listed and are
  marked. It names the publisher's active feed
  weights separately from weights used on recorded selections. The zero-output
  list ranks active feeds with recorded requests and no publication, only when
  the publication record covers the window.
- **Article failures by reason** follows the feed selected in Publication by
  feed. It counts terminal planner rejection records, not distinct addresses
  or recovered request attempts. The chart combines reasons outside the
  leaders as Other reasons; the full window list shows them separately.
  HTTP 429 stays distinct from other status codes and paywalls. Age,
  capacity and duplicate URLs are exclusions, not failures. One candidate has
  one final outcome per processing attempt, even when several requests failed.
- **Source losses by publisher**, next to the failure chart, lets an operator
  filter the closed-day losses from Publication by feed. Its timeline and
  table rank the configured number of publishers by matching losses over the window; expanding a publisher lists
  its affected feeds and links back to the feed comparison. A loss can match
  several reasons but counts only once per filter, including All source
  losses. Publisher names come from the current source list. Unmapped losses
  remain visible apart from the named publishers. The share denominator is all
  matching losses, not a publisher's article output or request count.
  A rate-limited download is failure evidence, not an attributed source loss.

## Selection

The publisher plot ranks recorded publisher IDs, not feed IDs substituted for
unknown ones. Selected article scores run from 0 to 1 and are not an
article-quality grade. A repeat penalty larger than the article's own points
gives 0. Rows saved as raw points are shown on the same scale.
Hardware's blue candles keep the min, max and median at their recorded values.
The tinted body spans the middle half, with a minimum visible height when
that span is positive but too thin to read. By UTC day pools saved
selections; by run keeps each run's scores separate.

**How selection scores add up** compares base score, repeat penalties,
first-use bonus and final selection score. Averages use only the same
complete rows in each slot, so the parts add up before rounding. Hover gives
the exact component averages. The top-scoring complete selections in the
latest or pinned slot show their recorded headline and source instead of an
article ID. An address appears once in that list even when chosen more than
once in a day. See [editorial selection](../sources/feed-curation.md) for
the scoring rule.

## Delivery

Content Curation asks the browser Query Door for bounded, explicit columns of
the consented `feed-health-state`, `selected-articles`, `rejected-articles`, and
`item-health` ledgers. It uses the same packed and live handoff, Query actions
and refresh rules as the rest of the Console. The
[packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff)
keeps missing data distinct from a recorded zero. Content Curation reads the preceding filed
feed day where available to establish a recovery at the start of the window.
It also keeps the preceding rejection day to pair the last closed publication
day with the planner, even in a one-day window ending today.
Each run/day switch changes only its own chart and reuses the loaded answers.
Resting history and closed-day publication stay daily. The page shell
supplies just chart settings and source-list labels and weights, not telemetry.

The former build-time Source health and yield, Source retirement evidence, and
Feed ranking discounts panels do not appear on these tabs. The content tab
also replaces the old combined feed/article fetch-failure panel with separate
feed checks and planner article reasons. The old
[`source-health.json` projection](../sources/health.md#three-facts-about-one-address-published-as-three-facts)
is still written; this does not change its contract or remove its historical
files.

## Design rationale

Keeping the tabs separate gives readers published coverage without mounting
pipeline diagnostics. Top publishers stacks shares rather than counts, so a
bar's height matches the headline and a busier day does not look more
concentrated. It ranks publishers, not feeds: a publisher with several feeds
would otherwise be split and fall out of the leaders. It ranks every bar on
its own because a window's fixed leaders can miss a day's largest publisher.
Overall volume belongs to Pipelines' Run health panel, and source cuts belong
to [Article inputs cut before summarizing](console-truncation.md). The removed
watchlist panel has no replacement here; the producer fields are unchanged.

## See also

- [console.md](console.md): console route questions.
- [../sources/health.md](../sources/health.md): what the saved feed rows and the source-health view say.
- [../../concepts/console-design/what-the-quality-and-source-panels-draw.md](../../concepts/console-design/what-the-quality-and-source-panels-draw.md): source/readout doctrine.
