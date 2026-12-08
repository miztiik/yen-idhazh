# Source Discovery

**Last Updated**: 2026-12-08
How a feed enters the catalog and how its identity survives a change in source or article labels.

## Live acquisition

[Feed harvesting](feed-harvesting.md) owns the TypeScript planner's feed and
article intake. `config/sources.json` supplies endpoints, identities, weights
and lifecycle, not topics. Denied or rejected responses are recorded by the
planner, not handed to digest workers as articles. There is no source quota by
section and no Python acquisition fallback. The native plan records the
verified selected member of that run; it does not open feeds.

Python probes and pipeline tests still fetch their explicitly named inputs
through their existing permission checks. A fixed draw binds each named article
to its carrying feed and uses the shared URL-key ID codec; it does not choose
article labels or authorize a digest publication. Saved editions and retained
replay continue to use their recorded identities and inputs without refetch.
The Python probe needs Bun and the locked shared contract package:
`bun install --frozen-lockfile --cwd packages/common-contracts`.

The sections below describe saved Python ranking evidence unless they explicitly
name current feed admission or the published leading stories.

## Sources are tiered, and the tier is scaled by the feed's own weight

The tier registry, configured defaults and weights
are owned by [source-classification.md](source-classification.md). Tier IDs are
stable keys, not ordinal values. Adding one changes configuration only.

| Tier | What it is | Examples |
| --- | --- | --- |
| 1 | The institution that *is* the fact | a lab's own blog, a central bank, a statistical agency, a regulatory filing, a company newsroom |
| 2 | Trade press that covers the beat daily | a specialist outlet, a wire's section feed |
| 3 | Community and aggregators | a forum, a link aggregator |

The tier sets the authority score. **Each feed also carries its own `weight`, and it multiplies that score.** The tier says what kind of source this is; the weight says how much we trust this particular one. Two feeds can be trade press and not be equally good, and the tier alone has no way to say so.

Multiplying rather than adding is what makes the weight mean something: a weighted-down institution stays below a full-weight one of the same tier, which is the whole point of turning it down.

The weight is also the reversible half of retirement. Drop a source to 0.5, watch what changes, then retire it - one field, no payload touched.

The consequence worth stating plainly: **a link aggregator is a vote, not a source.** It contributes rank to a URL already in the pool. It never discovers, because a site with no subject taxonomy cannot be asked for a subject.

### A speculative term ships with the condition that retires it

A signal nobody has measured may still be worth trying, and the honest way to try one is to write down what would kill it before it ships. The aggregator vote is the worked example: it was added with the condition "retire it if it fires on under 1 percent of planned items", the condition fired, and `collect.front_page_bonus` is gone. A vote is now a published fact about a story and moves no score at all.

Two things make this a rule rather than one decision.

- **A term that moves nothing almost every time and then decides the lead is a lottery, not a ranking term.** Nobody can attribute a move to it either way, which is the property that makes it unmeasurable rather than merely small.
- **A bonus nothing earns is still a moving part.** It has to be read, tested and reasoned about on every later change, and it pays for none of that.

Raising a weight is never the repair here. A story on an aggregator's front page *and* in our pool is by definition well carried, and `reach` already scores it.

`backend/tests/test_discover.py::test_a_vote_is_for_the_article_and_never_for_the_discussion_page` pins the half that is easy to break: an aggregator also offers a feed form whose `link` is the discussion page, and reading that would cast every vote for an address no feed can offer. It would fail silently, because a vote for a URL we do not hold looks exactly like no vote.

## One address per story

Deduplication is the whole point of collecting from many feeds, and it only works if the same article arriving three ways produces one address. Canonicalisation is therefore a load-bearing step, not tidying:

- The scheme and host are lowercased, a default port is dropped, and a leading `www.` goes. These are the same server.
- Campaign and click identifiers are stripped. They differ per referrer for the same article, so leaving them in means one story arrives as several.
- The fragment goes; a trailing slash goes from a non-root path.
- **What remains of the query is kept and sorted.** Stripping every parameter would be simpler and wrong: on plenty of sites the query *is* the article.

Known Python limitation: `backend/idhazh/discover.py` decodes retained query
pairs and rejoins them without URL encoding. `?a=x%26b%3Dy` and `?a=x&b=y`
therefore become the same address and `url_key`. Retaining a parameter does not
preserve encoded delimiters. Native TypeScript follows its separate
[resource address rule](../contracts/identity.md#typescript-resource-addresses).

Identity is the digest of the canonical address, and it lives in a payload field - never in a path, a filename or a URL. Paths are for humans and for globs.

## An address a healthy feed should not have offered

A working news feed syndicates promotional pages. An affiliate product review
arrives through a real outlet's real feed, summarizes cleanly, scores high on
faithfulness and publishes as a confident item.

That is not an evaluation defect and no threshold fixes it. A page of short
declarative marketing sentences is trivially entailed, so raising the
faithfulness bar rewards the wrong source and cuts real reporting first. The only
honest signal available before anything is spent is the address, so the control
sits at collection: `collect.blocked_url_markers` is a list of case-insensitive
substrings that never enter the pool.

Two rules keep it from becoming a censorship surface:

- **The entries live in `config/`, and the default is empty** (Guardrail #6). The knob
 is the shape; the list is a source-curation decision like the feed list beside
 it.
- **The feed's health row still counts what the feed offered.** What we accept is
 the pool's business, not the feed's. A source that syndicated a promo is not a
 source that failed, and folding the two counts together would quarantine a
 working feed.

**Block the narrowest thing that was measured.** `fool.com/the-ascent/` is the
publisher's affiliate case and is blocked; `fool.com/investing/` is not, because
no item from it has been observed to fail (Guardrail #10). A marker wide enough
to catch what has not happened yet is a marker nobody can defend.

## Ranking is arithmetic, not judgement

The day is decided before any model loads, by a score with four terms and one tie-break:

```
(tier weight * feed weight * reliability)
 + carriage_step        if more than one feed carried this address
 + watchlist_bonus
 + max(LensDef.weight over the story's lenses)
 + recency_weight * 0.5 ^ (hours old / recency_half_life_hours)
```

The authority of the source - its tier, scaled by that feed's own hand-set weight and again by the reliability its recent record earned - plus a step if more than one of our feeds carried the same address, plus a bonus for naming a watchlist entity, plus the heaviest theme it matched, plus a bonus for being recent. A story the best-trusted source carried is the day's story.

**Carriage is a step and never a multiplier.** `collect.carriage_step` fires once, at two carriers, and never grows, because three carriers is not three times the story. A multiplier on that first line does two wrong things at once: it compounds without bound, so a story on six feeds takes the day, and it pays in proportion to what the story already had - the same signal buying more on an institution than on a community feed, so the more a story needed the help the less it got.

`backend/tests/test_rank.py` asserts each term moves the order on its own, and that a field the score does not read moves nothing.

### The terms, in the order an editor set them

A score that only admitted stories needed its terms to point the right way. The same number also decides the order a reader meets ([../../concepts/placement.md](../../concepts/placement.md)), so the terms are ranked, and the ranking is the editor's. Each row's bound is the most that term can move one story, which is the only comparison available between a multiplier and an addition. `backend/tests/test_rank.py::test_the_terms_rank_in_the_order_the_editor_set` reads all four off `config/`, so a weight edit moves the bound rather than leaving this table stale.

| # | Term | The most it may move a story | Today |
| ---: | --- | --- | ---: |
| 1 | authority, times the feed's own weight | the tier span, `institution` minus `community` | 0.7 |
| 2 | decayed recency | `recency_weight` | 0.6 |
| 3 | the feed's reliability | `(1 - reliability_floor)` times the best tier | 0.5 |
| 4 | a watchlist subject | `watchlist_bonus` | 0.5 |

Two terms are not in that ranking and each has a different reason. **Carriage** is a tie-break rather than a ranked term: it is bounded from both sides rather than ranked against the four, and `backend/tests/test_rank.py::test_the_carriage_step_cannot_outrank_one_tier_step` reads both walls off `config/`. It may not reach the smallest gap between two tier weights - 0.3 today - or it would promote a community story past a trade-press one, and it may not fall to `ui.lead_shared_subject_weight` - 0.2 today - or a subject that recurs across a week would outrank a story two independent feeds carried today. It sits at **0.25**, the middle of what those two rules leave, and the middle is the point: both bounds are themselves estimates a person can edit, so a step pressed against either inverts a written rule the day somebody nudges the other. **The lens** is ranked by nothing here because the weight that pays it is per lens in `config/taxonomy.json`; the heaviest today is 0.3, which sits between rows 3 and 4.

**The four rows above are not the four lines of the formula**, and the difference is deliberate. The ranking splits the formula's first line in two - the authority a tier sets, and the reliability a feed's own record earns - because a person sets those from different config keys and tunes them apart. It then leaves out the two the paragraph above names.

**Row 1 is the term that decides the head.** Flatten every tier to 1.0 and almost every head slot changes hands. Institution feeds supply a small share of the stream and hold several times that share of the head; community feeds have never held any of it, and **a weight that has never put a story in the head is not yet distinguishable from zero there** - which is the reading that would overturn the community tier's 0.3.

**Every number above is an estimate and each says what would overturn it** (Guardrail #10). All four carry their current reading in the field description on `CollectConfig`, which is where a config key's comment lives in this project - `config/idhazh.json` is JSON and holds no comments.

**A term may reorder; it may never admit.** No weight, at any value, can pull a story past a gate it failed: `too_old` runs before anything is scored, and `max_per_source` and the day ceiling are counts rather than thresholds on the score. `backend/tests/test_rank.py::test_no_weight_can_admit_a_story_the_age_gate_refused` is that promise, driven with every bonus at once against a stale story.

Three details in that carry weight:

- **Authority is the best tier that carried the story, not the average.** One institution saying it makes it true however many aggregators repeated it, and averaging would let volume dilute provenance.
- **Recency is a bonus, not a filter.** It decays by half every `recency_half_life_hours` and never removes anything from the pool. Why that is a decay rather than a cutoff is [freshness.md](freshness.md).
- **Ties break on the canonical address.** Without a deterministic tie-break, two runs over identical feeds can publish different orders, and a re-run over the same feeds has to produce the same plan.

The consequence worth stating plainly: the planning step loads no weights, finishes in seconds, and produces the identical list on every re-run. That is what makes the expensive work shardable afterwards and a re-run cheap.

**Three of those terms and the score itself reach the reader.** `carried_by`, `watchlist_hit`, `on_front_page` and `rank_score` are published unchanged - this stage computes nothing extra for them - and what each one means on the item, and what an absent one means, is [../publishing/what-a-published-item-says-about-itself.md](../publishing/what-a-published-item-says-about-itself.md#an-item-says-why-it-is-here-and-whose-clock-its-time-is). `on_front_page` is a published fact and not a term, so a reader can still be told another desk led with a story that our own arithmetic placed on its own merits.

**The plan records every term, not just the total.** `PlannedItem` carries `authority_score`, `tier_score`, `feed_weight`, `feed_reliability`, `carriage_step`, `watchlist_bonus`, `lens_bonus` and `recency_bonus` beside `rank_score`, so an operator asking why a story ran gets the part of the score that carried it rather than only that it scored 1.84. `rank.score_terms` returns all eight from the one pass of arithmetic `score` already ran, so a term cannot disagree with the total it is part of, and the three authority factors all come from the single carrier that won the maximum rather than from different feeds. What each field holds, and what a null one means on a plan an earlier run wrote, is on [`backend/idhazh/contracts/run_plan.py`](../../../backend/idhazh/contracts/run_plan.py).

**The run manifest records which shape produced the order.** `rank.RANK_VERSION` is bumped whenever the scoring shape changes and lands in `RunRecord.rank_version`. A bump nothing records is a bump nobody can read, so the field and the constant have to ship together. It is null on a manifest written before the field existed, which reads as unknown.

### A second order over the same day: the leading stories

The day's item order is settled above and never moves. The day also publishes a
**second order over the same stories** - at most `ui.leading_stories` of them, in
`DigestDay.leads` - so the page has a first screen. Nothing is removed, hidden or
re-ranked: a lead names a story `items` already holds, in the place it already
holds it, and every story a rule turns away still publishes in the stream. What
the block *is* for a reader is
[../../concepts/digest.md](../../concepts/digest.md#the-days-leading-stories).

It is chosen across the whole day rather than off the head of the published
order, because that head is not a ranking: the plan extends one list per desk, so
the first stories on the page are the top of whichever desk sorted first in run
1. That is an accident of assembly, not a judgement about the news.

The arithmetic is one line:

```
lead_score = (lead_rank_weight * rank_score + shared_subject_term + multi_outlet_term) * freshness
```

`rank_score` is the published term above, unchanged. `shared_subject_term` and
`multi_outlet_term` are computed at assemble over the finished day. When
`assemble.top_stories_api.enabled` is true, `stage_assemble` calls the local
TypeScript service (`services/top-stories`, bound to `listeners.assembly` in
`config/hono-server.json`) over loopback through `backend/idhazh/ask_top_stories.py`
and fails fast on transport, contract or item-identity errors.

`group_same_story` prefers lead-eligible tellings (`high` or `medium` band, not
truncated, `feed` clock and readable text) as a cluster's anchor ahead of
ineligible tellings so a `low`-band item cannot hide a multi-outlet story. When
`faithful_outlets_today >= ui.lead_multi_outlet_floor`, `multi_outlet_term` adds
`min(lead_multi_outlet_cap, lead_multi_outlet_weight * log1p(faithful_outlets_today - floor + 1))`.
A collapse guard refuses clusters with at least three outlets whose summaries
collapsed to one identical text that is shorter than
`ui.lead_cluster_min_summary_words` or sits at `centroid_mean_cosine >= 0.999`.

**One fact earns one bonus.** A story takes the largest weight it earned and
never the sum, which is the rule `lens_bonus` already follows: two of the day's
running subjects in one title is not twice the story. And **lens overlap is
refused outright**. Within a desk the lens that fires is the desk's own theme, so
an overlap term would restate the per-desk cap - and worse, this page already
pays a weight to *under-carried* lenses, so paying the over-carried ones a second
time in the opposite direction would break the rule in the paragraph above. What
the reader loses is nothing: the cross-desk case it would have caught is already
priced by those weights.

**The term is a step, not a ramp.** A qualifying subject adds
`ui.lead_shared_subject_weight` and a subject that does not qualify adds nothing.
No measurement supports a shape between those two, and a shape nobody measured
may not justify a design (Guardrail #10).

A subject qualifies when **`ui.lead_cluster_floor` distinct feeds name the same
watchlisted entity in their published titles.** Multiple stories from one feed
count once. Article kind does not gate shared-subject qualification.

The title, never the body and never fetched text: the matcher reads words we
wrote and may only emit a slug the committed registry already holds, so a
hostile page can win a tag we already publish and can never mint one (Guardrail #11).

**Six eligibility rules run before any score**, and each excludes whatever the
story ranked: a `low` band story, a `truncated` one, one whose `time_source` is
not the feed, a folded cluster member (`same_story_as` is set), a
punctuation-only or untitled placeholder with no readable words, and a cluster
that trips the boilerplate-collapse guard. Article kind never gates Top stories
eligibility. Ineligible items stay in the regular stream.

**Five caps then bound the block**, and each answers a different question: a
desk may hold `ui.leading_per_desk`, a `source_id` may hold one, a story
**cluster** may hold one, a **subject** may hold one, and stories the feed dated
to the previous day may take `ui.lead_max_yesterday` seats ahead of today's. The
subject cap is the one that is not obvious. A running story crosses desks and
sources, so the first three do not bound it - three of five would clear all of
them - and a subject that genuinely deserves two of five means the day had fewer
than five distinct stories worth leading. The per-desk cap matters more than it
looks for the same reason: most of the committed registry is technology
companies, so the shared-subject term is structurally biased toward the AI and
business desks and this cap is the only thing holding it.

Ties break on higher `carried_by`, then `high` before `medium`, then the newer
story, then `item_id` ascending. The last is derived from the address, so it
cannot be gamed and two builds of one day are identical.

**Below `ui.leading_min` the block does not render.** Four real leads beat five
with one filler.

**Yesterday's stories fill the seats today has no story for.** The walk takes
stories dated to the previous day in score order only up to
`ui.lead_max_yesterday`. A story it sets aside for that is not refused: when the
walk ends with the block short, the set-aside stories fill the remaining seats,
strongest first, under the same desk, source and subject caps. They arrive after
every story dated today has had its turn, so they never displace one, and the
block still has to reach `ui.leading_min` to render. The build log's
`from_yesterday` counts how many leads the feed dated to the previous day.

**A full block is a property of a finished day.** The caps only bind when there
are stories left for them to turn away, and a day is built up over several runs
into one `date -u +%F`, so the most recent date on disk is a fraction of itself
for most of the day - few enough candidates that the block runs short with no cap
ever firing. So anything asking whether the block fills has to read a finished
day, which is any date except the newest one on disk, because an earlier date can
gain no more runs. `backend/tests/test_leading_stories.py` does exactly that, and
it counts the pool from the line the build log already writes for every story a
cap turned away, rather than running the selection a second time, so a day that
ran out of stories and a cap that refused them cannot be read as the same
failure.

#### Why yesterday's stories fill a short block instead of being refused

The cap exists so the block leads with today's stories, and it did, but it also
removed the whole block in the first hours of a UTC day, when almost every story
the feeds carry is still dated to the day before. Measured 2026-11-16 by
replaying the committed config over the first published payload of each of the
27 days from 2026-10-21: 8 had no block. The one that prompted the change held 58
stories, 2 of them dated to its own day. The catch-up seat and those left 2
leads, one under `ui.leading_min`, and four eligible stories were refused only
for their date.

With the fill, every one of those 8 first payloads gets a full block, and 15 of
the 27 change in all (the other 7 held 3 or 4 leads and now hold 5). The 25
finished days from 2026-10-22 to 2026-11-15 each ended on 5 leads, none dated to
the day before, so a finished day does not change.

The cost is age: of the 35 leads dated to the day before on those 8 first
payloads, 2 were over 12 hours old at build time and the oldest was 16.9. The
freshness multiplier already ranks older stories last, so a limit on the fill's
age is the next lever and is not built.

Rejected alternatives:

| Option | Why rejected |
| --- | --- |
| Raise `ui.lead_max_yesterday` to 3 | Fixes the 8 empty days with a 3 or 4 lead block, but also changes the 7 blocks that already existed and lets yesterday's stories outrank today's on every run. |
| Lower `ui.leading_min` to 2 | Fixes 5 of the 8, with a two-story block. |
| Retry with the cap lifted when the block is under the minimum | Lets yesterday's stories outrank today's inside that run, which the fill never does. |

#### Why a shared subject is worth less than a second carrier

**A signal is priced by how often it fires: the commoner one has to be worth
less.** A shared subject at the cluster floor fires several times as often as a
second feed carrying one address, so `ui.lead_shared_subject_weight` sits under
`collect.carriage_step`. The rule, not the arithmetic, is what is load-bearing -
a subject that recurs across a week may not outrank a story two independent feeds
carried today.

`backend/tests/test_rank.py::test_the_carriage_step_cannot_outrank_one_tier_step`
holds it, reading both numbers off the config rather than spelling them, so an
edit to the step moves the bound with it.

**The firing rate prices a signal; it does not by itself set the weight.** What a
weight buys has to be read against the gaps in a real day's scores, because the
same number that moves a story five places at the top of one day would leapfrog
the whole of another. A weight moved on evidence is moved by the per-run loop
that measures both, never by re-running a division.

The cluster floor follows the same reasoning in the other direction: raising it
costs a few stories a week and buys a stronger claim, because a story several
sources carried is a stronger claim than a story one did.

## Changing the source set without breaking history

Feed IDs remain stable. Move a curated retirement from `feeds` to `retired` so
the planner does not ask it and published items still resolve its name. A
rejected candidate that never entered `feeds` is not a tombstone.
[Feed health](health.md) separates source decisions from observed request
outcomes. When retiring a feed, remove its candidates from
`config/pipeline-tests.json` in the same change: a new draw requires the named
article's active feed, while retained verification needs no current assignment.

Reference dataset imports associate a host with a feed ID only when it is
unambiguous. They leave the historical vertical field unrecorded.

## Feed Admission Check

The **Feed Admission Check** is the source-entry review before adding or
restoring a feed. The standalone TypeScript package
[`packages/feed-probe`](../../../packages/feed-probe/) is a separate
instrument for this check. It uses the shared TypeScript source fetcher,
configured request controls, public-address check and bounded article count,
paywall evidence and text extractor. It makes no model call and changes neither
curation nor the pipeline health ledgers.
It fetches only feed and article targets; Python's separate robots policy is
unchanged.

The TypeScript probe is a minimum access check, not an editorial acceptance gate. Its
current limits matter when reading a green exit code:

- An ad-hoc address is compared with live and retired entries before
  it is fetched. The same feed URL or derived source ID stops the probe with
  exit code 2 and names the catalog rows it matches.
- A sampled article that fails extraction keeps its paywall evidence in the
 report: `json-ld`, `configured-marker`, `none` or `not-observed`. The
 machine-readable signal and the configured fallback are reported separately.
- `--articles` defaults to three. A final `paywalled` verdict needs at least
 two samples and matching paywall evidence on every sampled article. One
 sample, one paywall among mixed failures, or a single paywall plus a readable
 free article returns `paywall_not_confirmed` or passes on the readable article.
- **Any one readable article passes the feed.** Asking for three records all
 three results, but does not stop one free article hiding two blocked ones in
 the headline verdict. Review the per-article results, not only `passed`.
- A parser warning is recorded as `malformed` but does not fail the verdict.
 An undated feed can also pass, with `no_dated_entries` beside it.
- It does not apply the production freshness limit or decide whether the page
 is a single useful story. An article's successful status can carry a shape
 warning that the probe's verdict does not expose; see
 [item-health.md](item-health.md#stages-and-outcomes).
- A local pass establishes access from that machine on that date. It does
 not establish access from the GitHub runner or permission to reuse text for
 training. Publisher restrictions still apply.

Sample several articles and keep the report for review. To recheck a configured
feed, select it by ID rather than topic:

```text
bun run --cwd packages/feed-probe probe-feeds --from-config feeds --id <feed-id>
```

Admission remains a curator's decision. Ongoing feed availability and article
yield answer different questions and have different controls; see
[health.md](health.md).

### Three things a green probe does not tell you

**A feed that fails is not the same as a feed that is wrong, and the difference
is often the IP address.** A publisher can serve a valid feed to a developer
machine and refuse the runner outright. A source the runner cannot read is a
source this project cannot use, which is a retirement - but the tombstone says
that rather than blaming the publisher, and the instrument that settles it is the
item-health ledger after a week, not the probe.

**A feed read can succeed and still be worthless.** An address that answers HTTP
200 with a web page rather than a feed, or with a feed carrying zero entries,
records as a healthy read and supplies nothing to the pool. Health counts reads;
only yield counts items. A feed configured with the address of a web page can sit
green for weeks.

**Robots permission and training permission are different questions.** A
publisher can allow every ordinary crawler and name a list of AI training bots it
refuses. We are none of those user agents, so the fetch is allowed - but `corpus/`
commits article text as training samples, so the
publisher's stated intent and one of our uses point in opposite directions. This
is recorded rather than resolved: the maintainer takes that call, and if it goes the
other way the fix is one `retired_on`.

## Design rationale

**Classify what a piece says, not who publishes it.** A single outlet can
publish both reporting and its own announcements. Feed tiers still rank source
authority, but never substitute for article evidence in the leading block.

**The affiliate-page control sits at collection, not at the score.** An affiliate review that summarizes faithfully separates "the summary is wrong" from "the item should not be here" - every instrument in the eval ledger compares our summary to the article, and all of them pass. Collection is also the cheapest place a rejection can happen: a blocked address is never fetched, never summarized and never scored (Guardrail #2). Authority: maintainer, 2026-08-24, closing known defect 7.

Source coverage is a catalog question, not a requirement for an article to
receive a section. The former feed floor and per-desk counterfactual rank
comparison survive only as evidence on their saved plans and ledgers.

The lifecycle rules exist because the alternative was discovered the expensive way in other projects: a config edit that deletes an identifier silently invalidates every artifact that referenced it, and the breakage surfaces months later when someone loads an old payload.

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| A single link aggregator as the only source | No subject taxonomy; one global front page whose only tags are post types. Keyword queries against it are lexical - a query for a subject catches every casual mention of the word - and it carries no world, energy or regional coverage at all. |
| A market-prices vertical | A once-daily, statically-committed digest is the wrong instrument for a number that moves continuously. Kept as a lens so a structural story still surfaces. |
| Deleting a retired entry from config | Breaks every payload written under that id and forces a read-side migration. |
| Leaving a retired feed in the live `feeds` list with a status flag | Every run has to filter past it, and one missed filter is a request to a source we decided to stop asking. |
| Adding the feed weight to the tier score instead of multiplying | Addition lets a weighted-down institution overtake a full-weight one of the same tier, which is the opposite of what turning it down meant. |
| Raising the faithfulness threshold to keep affiliate pages out | They are faithful. Short declarative marketing prose is trivially entailed, so every cut that excludes them excludes real reporting first, and the bar rewards the source it should reject. |
| Retiring `cnn-world` over the syndicated affiliate pages | It is a working feed carrying real reporting. Retiring a whole source over three items it passed through costs the vertical a desk to fix a link filter. |
| Blocking `fool.com` entirely | The publisher's editorial case has not been observed to fail. The measured cut is the affiliate section, and nothing wider has been measured. |
| Taking the leading block from the first N of the published order | It ships the accident instead of the edit. That head is the top of whichever desk sorted first in run 1, which is a property of how the plan is assembled and not a judgement about the news. |
| A heat score for the leading block, computed in the browser | Read-time re-ranking makes a shared link show the recipient a different page from the one the sender saw, and the number behind it would be one nobody measured (Guardrail #10). Carmack, 2026-08-31. |
| `Front page at <source>.` as a lead's sentence | False. `on_front_page` says a salience feed voted, and more than one aggregator can be a salience feed - so naming the front page is wrong whenever the other one voted. |
| `Three sources covered this.` as a lead's sentence | `rank.merge` groups by canonical URL, so `carried_by` counts syndication of one address. Two outlets writing their own pieces produce two addresses and both read 1. The shipped sentence says how the report reached us, which is what the number means. |
| An `events`-based consequence proxy in the lead score | `events` names the kind of event and never its size - a seed round and a multi-billion acquisition both read `funding`. It would make every acquisition outrank every research paper, which is a rule about grammar rather than about importance. |
| Asking the summarizer for the lens, event and entity tags | A tag decides what a reader is shown under a filter, so a page that picks its own tags writes its own index entry - fetched text steering a control (Guardrail #11). It also adds decode tokens to the one stage that already dominates the run. A deterministic matcher costs no model time and returns the same answer on every re-run, which is the property the rest of this page's arithmetic already has. Andre, consulted 2026-08-26. |
| A per-feed weight only, with no tier | The tier is the reusable half: it is a fact about a kind of source, and a new feed inherits it without anyone inventing a number. |

## See also

- [freshness.md](freshness.md) - the run cadence, how age is scored, and what stops an article publishing twice.
- [../publishing/autotune-entity-linking.md](../publishing/autotune-entity-linking.md) - **the watchlist is a term list a person writes, so an alias nobody wrote down is an entity nobody finds.** That page is where a fitted match would be argued, and it records that relationships between entities have no definition yet; it is a stub today.
- [../../concepts/placement.md](../../concepts/placement.md) - what the day does with these scores: one order over every story, and the frame over its head.
- [health.md](health.md) - what every feed did on every run, and the quarantine that reads it.
- [trust-boundary.md](trust-boundary.md) - what happens to the text once a discovered link is fetched.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - the Collect stage and the invariants that hold across all stages.
- [../../concepts/config.md](../../concepts/config.md) - where the feed lists and caps live, and the knob-versus-identifier rule.
- [../contracts/schemas.md](../contracts/schemas.md) - the contracts these vocabularies are enums in, and the versioning rules.
- [../../concepts/principles.md](../../concepts/principles.md) - config-driven with sane defaults, and degrade rather than fail.
- [../../../CLAUDE.md](../../../CLAUDE.md) - the engineering contract, including schema versioning (section 11).
