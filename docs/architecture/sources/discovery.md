# Source Discovery

**Last Updated**: 2026-12-28
How a feed enters the catalog and how its identity survives a change in source or article labels.

## Live acquisition

[Feed harvesting](feed-harvesting.md) owns the TypeScript planner's feed and
article intake. `config/sources.json` supplies endpoints, identities, weights
and lifecycle, not topics. Denied or rejected responses are recorded by the
planner, not handed to digest workers as articles. There is no source quota by
section and no second acquisition path. The digest workers read the planner's
selected-articles file for that run; they do not open feeds.

Pipeline tests read their explicitly named inputs with the planner's own code. A
pipeline-test draw names each article with its carrying feed; the planner's
page-planning script
([planning pages a test names](feed-plan-runner.md#planning-pages-a-test-names))
derives its ID with the shared URL-key ID codec, reads its page once through the
planner's fetch checks and writes the planner's selected-articles file for the
digest workers. It does not choose article labels or authorize a digest
publication. Saved editions and retained replay continue to use their recorded
identities and inputs without refetch. The script needs Bun and the planner's
locked install: `bun install --frozen-lockfile --cwd services/feed-ingest-plan`.

The sections below describe the ranking evidence saved on older items unless
they explicitly name current feed admission or the published leading stories.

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

The consequence worth stating plainly: **a link aggregator is never a source of articles.** `config/sources.json` lists the two aggregator feeds under `salience`, apart from `feeds`, and no run reads them now. When they were read, each only voted for a URL already in the pool, and a saved item's `on_front_page` records that vote (null on new items). They never discovered, because a site with no subject taxonomy cannot be asked for a subject.

### A speculative term ships with the condition that retires it

A signal nobody has measured may still be worth trying, and the honest way to try one is to write down what would kill it before it ships. The aggregator vote is the worked example: it was added with the condition "retire it if it fires on under 1 percent of planned items", the condition fired, and `collect.front_page_bonus` is gone. Nothing reads an aggregator feed now, so the vote itself is gone too.

Two things make this a rule rather than one decision.

- **A term that moves nothing almost every time and then decides the lead is a lottery, not a ranking term.** Nobody can attribute a move to it either way, which is the property that makes it unmeasurable rather than merely small.
- **A bonus nothing earns is still a moving part.** It has to be read, tested and reasoned about on every later change, and it pays for none of that.

Raising a weight is never the repair here. A story on an aggregator's front page *and* in our pool is by definition well carried, and `reach` already scores it.

## One address per story

Deduplication is the whole point of collecting from many feeds, and it only works
if the same article arriving by two feeds produces one address. Canonicalisation
is therefore a load-bearing step, not tidying. Production follows the TypeScript
[resource address rule](../contracts/identity.md#typescript-resource-addresses):
it removes the fragment and keeps the query, a leading `www.` and a trailing
slash as the serializer emits them.

The labelling tools key a page by a rule of their own, in
`services/label-items/src/canonicalise-address.ts`:

- The scheme and host are lowercased, a default port is dropped, and a leading `www.` goes. These are the same server.
- Campaign and click identifiers are stripped. They differ per referrer for the same article, so leaving them in means one story arrives as several.
- The fragment goes; a trailing slash goes from a non-root path.
- **What remains of the query is kept and sorted.** Stripping every parameter would be simpler and wrong: on plenty of sites the query *is* the article.

That rule rejoins retained query pairs without URL encoding, so `?a=x%26b%3Dy`
and `?a=x&b=y` become one address there.

Identity is the digest of the canonical address, and it lives in a payload field - never in a path, a filename or a URL. Paths are for humans and for globs.

## An address a healthy feed should not have offered

A working news feed syndicates promotional pages. An affiliate product review
arrives through a real outlet's real feed, summarizes cleanly, scores high on
faithfulness and publishes as a confident item.

That is not an evaluation defect and no threshold fixes it. A page of short
declarative marketing sentences is trivially entailed, so raising the
faithfulness bar rewards the wrong source and cuts real reporting first. The only
honest signal available before anything is spent is the address, so the control
sits at collection: `harvest.url_exclusions` in `config/feed-ingest-plan.json`
is a list of host and path-prefix rules, and an address that matches one never
enters the pool ([policy settings](feed-ingest-policies.md#global-controls-and-evidence)).

Two rules keep it from becoming a censorship surface:

- **The entries live in `config/`** (Guardrail #6). The list is a
 source-curation decision like the feed list beside it, and a rule names a host
 and a path prefix, never a word that might sit anywhere in an address.
- **An exclusion is not a source failure.** What we accept is the pool's
 business, not the feed's: the planner keeps the discovery and counts the
 exclusion, and the offer never becomes a technical failure of the source
 ([feed-harvesting.md](feed-harvesting.md#request-and-extraction-controls)). A
 source that syndicated a promo is not a source that failed, and folding the two
 together would rest a working feed.

**Block the narrowest thing that was measured.** `fool.com/the-ascent/` is the
publisher's affiliate case and is blocked; `fool.com/investing/` is not, because
no item from it has been observed to fail (Guardrail #10). A rule wide enough
to catch what has not happened yet is a rule nobody can defend.

## Ranking is arithmetic, not judgement

Current runs use [TypeScript screening and ranking](feed-curation.md#fixed-score-preparation).
The digest keeps the verified selection order instead of ranking the articles
again.

Scores saved on older items combined the best carrier's authority, a flat
carriage step, watchlist and lens bonuses, and decayed recency. Each term is
read as recorded; null means the producer did not record it.
`RunRecord.rank_version` identifies the run's scoring version: it reads
`selected-articles-<file schema version>-0-to-1` for a run recorded now. The
[published item reference](../publishing/what-a-published-item-says-about-itself.md)
explains what those facts mean for a reader.

### A second order over the same day: the leading stories

The day's item order is settled above and never moves. The day also publishes a
**second order over the same stories** - at most `ui.leading_stories` of them, in
`DigestDay.leads` - so the page has a first screen. Nothing is removed, hidden or
re-ranked: a lead names a story `items` already holds, in the place it already
holds it, and every story a rule turns away still publishes in the stream. What
the block *is* for a reader is
[../../concepts/digest.md](../../concepts/digest.md#the-days-leading-stories).

It is chosen across the whole day rather than off the head of the published
order. The stream preserves each run's block; its first stories are not a
fresh ranking of the whole edition.

The score is one weighted sum:

```
score = lead_reach_weight     * reach
      + lead_today_weight     * today
      + lead_freshness_weight * freshness
      + lead_article_weight   * article
      + lead_watched_weight   * watched
```

Every part runs from 0 to 1. Each weight also runs from 0 to 1 and the five must
add to 1, which config loading checks, so every score runs from 0 to 1 and a
weight reads as the most its part can be worth. The highest score leads.

| Part | What it reads | How it becomes 0 to 1 | Weight and default |
| --- | --- | --- | --- |
| `reach` | `story_newsrooms`: the newsrooms on today's group together with the whole group on the last earlier day the story ran | `min(1, ln(story_newsrooms) / ln(ui.lead_full_newsrooms))` | `ui.lead_reach_weight`, 0.35 |
| `today` | `newsrooms_today`: the newsrooms on today's group | `min(1, ln(newsrooms_today) / ln(ui.lead_full_newsrooms))` | `ui.lead_today_weight`, 0.25 |
| `freshness` | the age of the newest report in today's group | the [freshness curve](../../concepts/placement.md#the-leading-scores-freshness-curve) | `ui.lead_freshness_weight`, 0.15 |
| `article` | the saved `rank_score` of the story's lead article | among the stories that pass eligibility and have a reason, the share of the others whose score is lower; 1 if there is no other; 0 with no saved score | `ui.lead_article_weight`, 0.15 |
| `watched` | whether the title names a watched subject that qualifies | 1 or 0 | `ui.lead_watched_weight`, 0.10 |

A newsroom is a feed's `publisher_id`, or the feed itself where it has none, so
two feeds of one publisher count once. Counting on a log scale means the second
newsroom moves a story far more than the twentieth: with
`ui.lead_full_newsrooms` at 20, one newsroom scores 0, three score 0.37, five
0.54, ten 0.77, and twenty or more score 1.

`services/cluster-stories` counts both newsroom figures for each group, because
it owns newsroom identity and reads the earlier days; a story in no group is one
newsroom. It also writes `story_newsrooms` on the day's kept story. When
`assemble.top_stories_api.enabled` is true, it calls the local TypeScript Top
stories service (`services/top-stories`, bound to `listeners.top-stories` in
`config/hono-server.json`) over loopback during `assemble-story-day` and fails
fast on transport, contract or item-identity errors. The reply carries each
lead's five weighted parts, which add up to its score.

[`summarizeStoryClusters`](../../../services/cluster-stories/src/summarize-story-clusters.ts)
prefers lead-eligible tellings (`high` or `medium` band, not truncated, `feed`
clock and readable text) as a cluster's anchor ahead of ineligible tellings so
a `low`-band item cannot hide a multi-outlet story. A story whose
`story_newsrooms` reaches `ui.lead_multi_outlet_floor` earns the multi-outlet
reason, and its sentence names today's share when an earlier day added
newsrooms. A collapse guard refuses clusters with at least three outlets whose
summaries collapsed to one identical text that is shorter than
`ui.lead_cluster_min_summary_words` or sits at `centroid_mean_cosine >= 0.999`.

**One fact earns one bonus.** A story earns the watched part once, however many
of the day's running subjects its title names: two of them is not twice the
story. And **lens overlap is refused outright**. Within a desk the lens that
fires is the desk's own theme, so an overlap part would restate the per-desk
cap - and worse, this page already pays a weight to *under-carried* lenses, so
paying the over-carried ones a second time in the opposite direction would
break that rule. What the reader loses is nothing: the cross-desk case it
would have caught is already priced by those weights.

**The watched part is a step, not a ramp.** A qualifying subject earns the whole
`ui.lead_watched_weight` and any other story earns none of it. No measurement
supports a shape between those two, and a shape nobody measured may not justify
a design (Guardrail #10).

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
companies, so the watched part is structurally biased toward the AI and
business desks and this cap is the only thing holding it.

Ties break on higher `carried_by`, then `high` before `medium`, then the newer
story, then `item_id` ascending. The last is derived from the address, so it
cannot be gamed and two builds of one day are identical.

**Below `ui.leading_min` the block does not render.** Four real leads beat five
with one filler.

**Each lead says why in two forms.** `reason` is the sentence a reader checks
against the story. `reason_kind` names the claim it makes, and `reason_subject`
carries the watched subject's name when the claim is about one (`shared-subject`
or `watchlist`), so a page can write a short tag without parsing the sentence.

**The publisher keeps the block's history for the day.** Each lead carries
`first_led_at`, the UTC instant the story first led, and `earlier_leads` lists
the stories that led earlier in the day, newest drop-out first. The previous
version of the same day file is the only history read, so the input does not
grow with the runs or the archive. A story keeps its time when another of its
articles leads it, because both are matched through the day's grouping
(`same_story_as`). A lead recorded before the field existed stays unknown rather
than looking new.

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
gain no more runs. `SelectionRunRow` records `candidate_count`, `selected_count`
and every eligibility and diversity cap omission count per run without running
selection a second time, so a day that ran out of stories and a cap that refused
them cannot be read as the same failure.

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
freshness part already ranks older stories lower, so a limit on the fill's
age is the next lever and is not built.

Rejected alternatives:

| Option | Why rejected |
| --- | --- |
| Raise `ui.lead_max_yesterday` to 3 | Fixes the 8 empty days with a 3 or 4 lead block, but also changes the 7 blocks that already existed and lets yesterday's stories outrank today's on every run. |
| Lower `ui.leading_min` to 2 | Fixes 5 of the 8, with a two-story block. |
| Retry with the cap lifted when the block is under the minimum | Lets yesterday's stories outrank today's inside that run, which the fill never does. |

#### Why a shared subject is worth less than a second carrier

With the default weights a second newsroom on today's group adds about 0.14,
reach and today together, and a qualifying watched subject adds 0.10. So of two
otherwise equal stories, the one two newsrooms carried leads the one that only
names a watched subject. The weights enforce that order, not this sentence:
moving them means checking it again.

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
[`packages/feed-probe`](../../../packages/feed-probe/) is the instrument for this
check. It uses the shared TypeScript source fetcher,
configured request controls, public-address check and bounded article count,
paywall evidence and text extractor. It makes no model call and changes neither
curation nor the pipeline health ledgers.
It fetches only feed and article targets, and no code reads robots files
([trust-boundary.md](trust-boundary.md#no-code-reads-robots-files)).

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
[feed-availability.md](feed-availability.md) for the planner's rest and
retirement, and [health.md](health.md) for the saved yield record.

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
is recorded rather than resolved; if it goes the
other way the fix is one `retired_on`.

## Design rationale

**The leading score is a sum of parts that each run from 0 to 1.** A sum that
mixes an unbounded saved score with bonuses, then scales the total by age, puts
every day on its own scale, so a weight means something different each time.
With each part on 0 to 1 and weights that add to 1, a score means the same thing
on any day and each weight is the most its part can be worth. Adding rather
than multiplying keeps the parts apart: an age multiplier would silently shrink
every other part, so age is one part with its own weight.

**The article part is a share, not the saved score.** `rank_score` has no fixed
range, and its scale moves with how a day was planned, so no constant divides it
onto 0 to 1, and dividing by the day's largest value would let one outlier press
every other story toward 0. The share of stories with a lower score is 0 to 1 by
construction and moves only when the order moves.

**Reach counts two days.** A story that broke yesterday and is still being
reported today has been carried by more newsrooms than today's group shows. So
reach counts today's group together with the whole story on the last earlier
day it ran, the same day `newsrooms_previous_day` counts, and a developing story
is not ranked as though it began this morning. The `today` and `freshness` parts
still read today alone, so a story newsrooms stopped adding to does not lead on
yesterday's numbers. Only the last earlier day counts, so a week-long story does
not collect a week of newsrooms.
**Classify what a piece says, not who publishes it.** A single outlet can
publish both reporting and its own announcements. Feed tiers still rank source
authority, but never substitute for article evidence in the leading block.

**The affiliate-page control sits at collection, not at the score.** An affiliate review that summarizes faithfully separates "the summary is wrong" from "the item should not be here" - every instrument in the eval ledger compares our summary to the article, and all of them pass. Collection is also the cheapest place a rejection can happen: a blocked address is never fetched, never summarized and never scored (Guardrail #2).

Source coverage is a catalog question, not a requirement for an article to
receive a section. The former feed floor and per-desk counterfactual rank
comparison survive only as evidence in saved digest blocks and ledgers.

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
| `Front page at <source>.` as a lead's sentence | False. `on_front_page` on a saved item says a salience feed voted, and either of two aggregator feeds could have - so naming the front page is wrong whenever the other one voted. |
| `Three sources covered this.` as a lead's sentence | Historical `carried_by` counts syndication of one address, not independent reporting on one story. The shipped sentence says how the report reached us. |
| An `events`-based consequence proxy in the lead score | `events` names the kind of event and never its size - a seed round and a multi-billion acquisition both read `funding`. It would make every acquisition outrank every research paper, which is a rule about grammar rather than about importance. |
| Asking the summarizer for the lens, event and entity tags | A tag decides what a reader is shown under a filter, so a page that picks its own tags writes its own index entry - fetched text steering a control (Guardrail #11). It also adds decode tokens to the one stage that already dominates the run. A deterministic matcher costs no model time and returns the same answer on every re-run, which is the property the rest of this page's arithmetic already has. Andre, consulted 2026-08-26. |
| A per-feed weight only, with no tier | The tier is the reusable half: it is a fact about a kind of source, and a new feed inherits it without anyone inventing a number. |

## See also

- [freshness.md](freshness.md) - the run cadence, how age is scored, and what stops an article publishing twice.
- [../publishing/autotune-entity-linking.md](../publishing/autotune-entity-linking.md) - **the watchlist is a term list a person writes, so an alias nobody wrote down is an entity nobody finds.** That page is where a fitted match would be argued, and it records that relationships between entities have no definition yet; it is a stub today.
- [../../concepts/placement.md](../../concepts/placement.md) - what the day does with these scores: one order over every story, and the frame over its head.
- [health.md](health.md) - what the saved feed rows say, and what the source-health view publishes.
- [feed-availability.md](feed-availability.md) - the planner's rest and retirement rules.
- [trust-boundary.md](trust-boundary.md) - what happens to the text once a discovered link is fetched.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - the Collect stage and the invariants that hold across all stages.
- [../../concepts/config.md](../../concepts/config.md) - where the feed lists and caps live, and the knob-versus-identifier rule.
- [../contracts/schemas.md](../contracts/schemas.md) - the contracts these vocabularies are enums in, and the versioning rules.
- [../../concepts/principles.md](../../concepts/principles.md) - config-driven with sane defaults, and degrade rather than fail.
- [../../../CLAUDE.md](../../../CLAUDE.md) - the engineering contract, including schema versioning (section 10).
