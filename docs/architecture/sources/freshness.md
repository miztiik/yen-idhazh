# Freshness and Identity

**Last Updated**: 2026-12-18

How often the pipeline runs, what makes an article worth today's slot, what stops the same article being published twice, and how an item keeps its name across the runs of one day. This page owns the decisions the planner makes before any model loads.

The TypeScript planner records first sight of every address a feed offers in its own `discovered-articles` ledger and reads the configured `discovered_articles.lookback_days` of it ([planner feed history](planner-feed-history.md)). [Candidate screening](feed-screening.md) refuses an article that is too old, already published or already failed today, and [selection](feed-curation.md#fixed-score-preparation) scores what is left. No run reads the saved `seen` rows to date an article ([state-ledgers.md](../contracts/state-ledgers.md#what-each-ledger-answers)). Publication records which addresses reached the digest, and that record is what stops a repeat.

## The run schedule

The UTC schedule is declared in the
[digest workflow](../../../.github/workflows/digest.yml). The digest is a thing
you open in the morning and again after lunch, and a less frequent run makes the
afternoon read stale by construction. The exact workflow trigger contract is
[../../reference/github-actions.md](../../reference/github-actions.md).

**The earliest scheduled slot exists so the morning read is not waiting on the
pipeline.** Historical run measurements showed that GitHub start delays and
long runtimes can push publication later than intended. More recent run-list
evidence also showed that scheduled jobs may start late, but the list did not
identify which configured slot produced each run. The workflow is the source
for the current schedule. Its early slot closes the overnight gap, so a story
that broke late in the evening can be read near the start of the next UTC day.

The workflow keeps scheduled runs off the hour to reduce scheduler contention.

Scheduled runs can overlap when start delays and runtimes cross. Nothing queues
a content refresh run behind another. The planner
[temporarily skips another run's selected articles](planner-feed-history.md#curated-retirement-and-external-outcomes)
before fetching their pages. When planning phases still overlap or a checkout
predates that selection, the
[publish gate](../publishing/committing.md) drops items the day's edition
already holds and publishes what remains. Each run keeps its own writer
identity; no shared queue is added.

Scheduled runs for the same UTC date append to one dated digest rather than
replacing it, so the day grows through the day. That is only safe because an
item's identity does not depend on its rank - see below.

## Age is a gate first and a weight second

The planner refuses an article whose known age is past
`curate_articles.global_age_ceiling_hours` (36 hours) before it ranks anything.
The refusal is `REJECTED_SCREENING_AGE_CEILING`, and its saved row carries the
UTC cutoff the ceiling set for the run, `freshness_cutoff_at`
([rejection persistence](feed-screening.md#rejection-persistence)).

Inside that ceiling age still moves the score: `triage.recency_weight` (0.6
points) halves every `triage.recency_half_life_hours` (18 hours). Both keys are in
`config/feed-ingest-plan.json`, and
[the selection formula](feed-curation.md#fixed-score-preparation) owns how an
unknown or near-future age is treated. The gate decides what may be published;
the bonus decides the order of what is left. The
[design rationale](#age-is-a-hard-gate-and-not-only-a-weight) says why the gate
is hard.

The gate reads the date the run believes, not the date the feed printed - so a future stamp cannot buy an item its way past the gate, and an undated article is judged on when we first saw it.

For a feed, only a timestamp on the item can date that article. A channel
publication or build timestamp describes the feed, not its individual stories,
so an undated item has no source date.

## An undated article is dated by first sight

An article with no usable item timestamp, or one stamped more than `collect.max_future_hours` ahead, takes the earliest time the planner recorded its address in `discovered-articles`. That ledger keeps the earliest sight by canonical URL across feeds and fetches, so another feed or a later fetch cannot renew an article's age, and the planner reads `discovered_articles.lookback_days` (90) of it ([planner feed history](planner-feed-history.md#named-evidence-and-independent-windows)). A first sight is when the planner saw the address, not when the article was published, so the item records it as `first_seen` ([below](#the-item-says-which-of-the-two-clocks-answered)).

With no record the age is unknown: null timing and zero recency, and the article stays eligible. Refusing it would discard every article from a feed that omits dates, and the cutoff is policy, not proof of freshness ([selection](feed-curation.md#fixed-score-preparation)).

## A date in the future is ignored

A feed that stamps tomorrow on today's article takes the top slot every single run, forever. `collect.max_future_hours` (6.0) is the tolerance: a publish date more than six hours ahead of now is discarded, and the item falls back to first sight like any undated one.

Six hours, not zero. Clock skew between a publisher and the runner is real and small; an embargo stamp is real and large. Six hours separates them without needing to know which is which.

## The item says which of the two clocks answered

Saved items can record the time **and** its clock: `feed`, `first_seen`, or
`unknown` where neither supplied a time. The consumer must not infer a clock
from the stamp alone.

This is the fix for a real hazard, not tidiness. Both fallbacks above - an undated article and a date too far ahead - replace the publisher's time with ours **silently**. A page that prints the time without the label is repeating our own clock as though it were the source's, which is the same class of mistake as forwarding a feed's future stamp. What the published field means and what an absent one means is [../publishing/what-a-published-item-says-about-itself.md](../publishing/what-a-published-item-says-about-itself.md#an-item-says-why-it-is-here-and-whose-clock-its-time-is).

## Publishing twice is prevented by a record, not by a window

An article published at 23:00 on Monday is seven hours old at 06:00 on Tuesday. Any freshness rule you can write will happily plan it a second time.

So the assemble stage files every address it published into the published ledger, one raw file a run under `state/raw/published/<YYYY>/<MM>/<DD>/`. The planner skips any address already in it within `collect.published_window_days` of its run (730 days in `config/idhazh.json`), refusing it as `ALREADY_PUBLISHED` ([screening](feed-screening.md#gates-and-timing)). The publication step reads the same ledger over the same setting and refuses a selected candidate that holds an address already published inside it. That refusal is the backstop for a plan made from an older checkout than the ledger it publishes into, and a plan made from the current ledger never meets it ([why one window](#the-planner-and-the-publication-step-read-one-published-window)). **The assemble stage writes the ledger, not the planner** - until a digest is committed, nothing was published, and a run that dies mid-way must not leave behind a claim that it finished.

No run rewrites a row another run filed. A mutable `published` flag would turn an append into a read-modify-write over the whole history, and two runs racing on that would lose rows.

### The published ledger files by day, and the read carries a cover

The published ledger files by day: one day per digest date. That day mirrors the day the rows are derived from, and its dedupe read carries `collect.published_window_days`, a cover the committed config sets to 730, or two years. `ledger.load_published` opens the days in range and no others, so the guard answers "was this address published inside the cover?" at a cost that does not grow with the history; `-1` reads every held month, one at a time. The gardener loader refuses a compaction that keeps fewer days than the cover reads ([what the loader refuses](../../concepts/config/idhazh-gardener.md#what-the-loader-refuses)).

**The grain is a day.** The digest tree is already day-partitioned and every published row is derived from one of those days, so one partition rule covers both. Taking a day off the record names one day, where a month file would need a row deleted inside it and an append-only ledger cannot express a deletion. And two runs never share a file: the ledger door gives each writer a file of its own ([persistence.md](../contracts/persistence.md)).

The unbounded read holds one held month's rows and the answer while it reads, however long the history grows.
`backend/tests/test_ledger.py::test_the_unbounded_cover_reads_one_held_month_at_a_time`
checks that it asks for each held month. It does not measure peak memory.

**The row carries no address, and the address is recoverable.** `PublishedRow` holds `url_key`, `published_on` and `item_id`; nothing on the read path opens an address. A person who wants the address back does a two-step join, and the answer is exact:

1. Read that day's rows with `ledger.load_days(state, LedgerName.PUBLISHED,
 [day], model=PublishedRow)`. The files are parquet, so a grep no longer finds
 a row. A row gives `published_on` and `item_id`.
2. Open `frontend/public/digest/<YYYY>/<MM>/<DD>/digest.json` for that date and
 read `source_url` off the item with that `item_id`.

Worked, on a real row: `published_on` 2026-08-26 and `item_id` `india-4491424356` name the item in the first file below, and its `source_url` is the article's own address:

```text
frontend/public/digest/2026/08/26/digest.json
-> items[item_id == "india-4491424356"].source_url
```

The join keeps holding because retention may never touch a day's JSON payload
([../publishing/layout.md](../publishing/layout.md)) - it deletes old visuals and
nothing else. The direction that is harder is address to row: that needs the
sha256 of the canonicalised URL computed first, which is a tool run rather than a
grep. The [item troubleshooting guide](../../how-to/troubleshoot-one-url.md)
explains how to inspect CI records for a processed item.

## A failed article is not retried on the same UTC day

The published ledger stops a repeat of a **success**. It cannot stop a repeat of
a **failure**, because a failure is never published - so every later run of the
same day would plan the same paywall again and get the same paywall.

Measured over 2026-08-24 to 2026-08-29: **233 addresses were attempted more than
once inside one day, 231 of them never succeeded on any attempt, and 403 repeat
attempts bought 2 items.** On a five-run day, runs 2 to 5 each spent 8 to 41
slots re-reading a locked door.

So the planner reads today's rows of the item-health ledger - one
day's files, so the read costs one day whatever the archive holds - and drops any
address that failed today
with a code in `collect.settled_failure_codes`, refusing it as `SETTLED_FAILURE`. The shard's `record` stage files
its rows when the shard finishes, and the shard's commit step commits them
once. A later run sees only the evidence already in its checkout. The default
read names the raw day directory, not an `index.json` that no raw day contains.

The committed list contains every item-health failure code the planner can
act on, including capacity and infrastructure failures such as `not_attempted`,
`shard_out_of_time`, `model_unreachable`, `model_timed_out`, `network_error`,
`http_server_error`, `http_rate_limited` and `unknown`. The planner excludes
`robots_denied`, `robots_unreachable` and `summary_too_short` from its failure
vocabulary; those codes do not settle an article. Removing a code from the
configured list allows later runs to retry it. An empty list disables this
exclusion.

The window is the day, not the address's lifetime. A metered paywall resets, a
site is redesigned, a 404 becomes a 200. Tomorrow asks again.

The planner distinguishes a published address from a settled failure. One
means the reader already received it; the other means acquisition stopped
without a published article.

## An item's name comes from its address

The [digest item ID](../contracts/identity.md#typescript-resource-addresses) is the fixed `article-` prefix and sixteen Crockford base32 symbols - the first 80 bits of the address key - so the same address is the same item on every run of a day. A later run recognises the work an earlier one already did, and an article that moves one place in the ranking arrives as itself and publishes once. The edition still checks published addresses by full key; the short ID is not a substitute for it.

**Old IDs are never rewritten.** The reader accepts every shape the archive holds - a vertical prefix with a decimal suffix, and the current `article-` form. Sorting or rewriting across formats would break saved links.

## What sizes a run

[Selection](feed-curation.md#current-score-and-exact-choice) owns what is chosen. How many articles a digest run may choose is the smaller of `run.safety_ceiling_per_run` and the planner's `curate_articles.article_limit`, so the ceiling sizes the run. It protects the worker rather than the reader: it sizes the worst case a shard has to finish, and a worker killed at `run.shard_timeout_minutes` uploads nothing, so the items it held are lost ([run limits](../../concepts/config/run-limits.md)). A smaller run is a smaller worst shard, so lowering the ceiling is how a slow worker is answered.

## What sizes a day

`run.safety_ceiling_per_day` is a separate setting in [`config/idhazh.json`](../../../config/idhazh.json). It limits what the whole day may publish across all its runs: the publication check refuses a selected candidate whose new items, added to the items the day's edition already holds, would pass it. So it counts what earlier runs of this date actually put in front of a reader, and a run that planned an item and then failed to publish it costs the day nothing.

**Both ceilings are guardrails, not rules.** They only ever refuse. Neither ranks content or reorders it, and a day under its ceiling is untouched. Lowering the day ceiling is an editorial decision about how long a day should be.

## How much of a day one publication may be

No setting fixes it. The planner discounts each further article from one feed or
website within a selection and reserves no share for any source
([feed-curation.md](feed-curation.md#current-score-and-exact-choice)).

**A fixed count is a moving share, so a fixed share would need its own
measurement first.** Ten items is a rounding error on a day of hundreds and a
quarter of a day of four, so the number that needs bounding is the share. Setting
one needs a run measured at it first (Guardrail #10).

## The same story at two addresses is grouped after publication

[Candidate screening](feed-screening.md) owns current intake;
[story grouping](../publishing/autotune-content-similarity.md) owns grouping
across published items. The planner has no selection-time similarity pass and
collapses only identical canonical addresses.

The exact-address collapse joins two feeds carrying the identical URL. It does nothing for one story told by two outlets, which is two addresses and two `url_key`s - two outlets covering one announcement are one story to a reader and two rows to the planner.

## Design rationale

Same-day failure memory avoids spending later runs on articles already tried,
even when the failure describes capacity or infrastructure rather than the
article. This gives up articles that a later attempt could recover. The policy
lives in the configured code list so that trade-off can change without a code
edit; the read stays bounded to the run's UTC day and tomorrow asks again.

The early slot was chosen instead of a late-night slot. Both add an attempt and
cost runner time, but the early slot puts the work near the start of the UTC
day a reader is about to open. Articles from late evening remain in the pool
until that slot, within the planner's age ceiling.

### Age is a hard gate and not only a weight

A weight cannot do the gate's job. Authority is a fixed number of points per
feed and the recency bonus is capped at `triage.recency_weight`, so a heavily
weighted feed's back catalogue can outrank a fresher story from a lighter feed
([score](feed-curation.md#fixed-score-preparation)). The gate removes that case
before ranking.

The gate costs articles, and the cost is chosen. Where supply exceeds the slots,
the ranking chooses which good candidate to leave out and never whether to
publish at all, so a refused old item is a slot a fresher item took. Where
supply falls short, unused slots mean exhausted supply
([selection](feed-curation.md#worked-choices-and-capacity)): a quiet day is a
shorter run, not an older one.

If a story matters, a top feed carries it today, so an old item in the pool is a
signal about the feed list rather than about the story. Refusals are saved with
their reason, so a thin day can say whether the gate or a quiet feed list did
it. The threshold is `curate_articles.global_age_ceiling_hours` in
`config/feed-ingest-plan.json` and moving it is a config edit.

### The planner and the publication step read one published window

Both answer "was this address already published?", so both read `collect.published_window_days` and the planner has no window of its own. A planner window shorter than the publication window lets an address published inside the gap pass planning, rank into the selection and be summarized, and then publication refuses the whole selection - not that one address - after every worker shard has run. The gap also buys nothing: an address the planner lets through there could never have been published.

The price is a wider read before the first fetch, bounded by the cover rather than by the repository's age (Guardrail #12). On a development machine the planner's two published reads (the run's day and the next) took about 3.2 s over the full 730 days of the committed ledger, against 0.6 s over 7 days: 59 files and 44,000 rows per read against 16 files and 3,900 rows. Rows grow with the days published, so a full two years is an estimate of about 5 times that, and the plan job has 6 hours. The planner reads a finite window only, so a cover of `-1` (never forget) fails planning at load rather than letting the two readers disagree again.

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| A daily item cap | Decides how many good articles a day is allowed to have before knowing what the day contains. The score orders the articles and a cap only truncates that order; `run.safety_ceiling_per_day` guards the day and decides nothing else. |
| Treating an undated article as brand new every run | It would win the top slot on every run forever. First sight is the fix, and it costs one append-only row in `discovered-articles`. |
| Rejecting any future date outright | Clock skew between a publisher and the runner is normal and small. A zero tolerance would drop real articles for being three minutes early. |
| Keeping rank position as the item id | Run 2 of a day renumbers every story, and anything that moved one place publishes twice. |
| Writing the published ledger at plan time | A run that dies mid-way would leave behind a claim it published something it did not, and the article would never be publishable again. |
| Keeping `canonical_url` on the published row for forensics | No reader opens it, and every row recovers its address by joining `item_id` and `published_on` against a day payload retention may not touch. |

## See also

- [feed-curation.md](feed-curation.md) - how the planner scores and chooses articles: age, recency and the article limit.
- [planner-feed-history.md](planner-feed-history.md) - the planner's own first-sight and feed-health evidence.
- [discovery.md](discovery.md) - how a feed enters the catalog and how the source set changes.
- [../contracts/schemas.md](../contracts/schemas.md) - the row contracts under `state/`, and the rule that decides when a ledger shards.
- [health.md](health.md) - the saved feed-health and retirement rows, and the source-health view folded from them.
- [../contracts/determinism.md](../contracts/determinism.md) - the recorded input manifest that makes "this re-run changed nothing" checkable.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - the stages, and which of them see the whole day.
- [../../concepts/config.md](../../concepts/config.md) - where these knobs live and the knob-versus-fact rule.
- [../../reference/github-actions.md](../../reference/github-actions.md) - workflow names and exact triggers.
- [../../../CLAUDE.md](../../../CLAUDE.md) - the engineering contract.
