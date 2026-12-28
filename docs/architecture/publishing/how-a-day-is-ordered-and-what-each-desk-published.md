# How a day is ordered, and what each desk published

**Last Updated**: 2026-12-28

Two orders run over one day and they answer different questions: the stream is
every story in the order each run added it, and the leading block is the day's
best few chosen across the whole day. Neither removes anything. This page holds
both, the weighted score behind the block, and the three fields each desk
carries saying why it ran what it ran. What one story says about itself is
[what-a-published-item-says-about-itself.md](what-a-published-item-says-about-itself.md).

## Where the page order comes from

Two orders run over one day and they answer different questions. The stream is
every story the day carries, in the order each run added them. The leading block
is the day's best few, chosen across the whole day and drawn above the stream.
**Neither removes anything**: every story is in the stream whether or not it
leads and whether or not a group folded it.

```mermaid
%%{init: {"theme": "base", "htmlLabels": false, "themeVariables": {"background": "#ffffff", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f1f5f9", "clusterBorder": "#64748b", "titleColor": "#1f2937", "edgeLabelBackground": "#f8fafc", "fontSize": "14px"}}}%%
flowchart TD
  subgraph plan["plan - before summarization"]
    signals["TypeScript planner selection"] --> rank["Selected-articles file<br/>records the selected order and score"]
  end
  subgraph assemble["assemble - after each scheduled read"]
    rank --> fold["cluster-stories API (loopback)<br/>guarded-centroid clustering<br/>with lead-eligible anchors and cluster signals"]
    fold --> stream["Sealed order for current items;<br/>placement.place within legacy run blocks"]
    fold --> lead["services/top-stories (loopback)<br/>weighted score across the WHOLE day"]
    subject["a subject several sources named"] --> lead
    covered["newsrooms on the story,<br/>today and the last earlier day"] --> lead
    age["how old the story is NOW"] --> lead
  end
  stream --> page["the published day"]
  lead --> page

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef sysIngest fill:#f1f5f9,stroke:#0f766e,stroke-width:1.5px,color:#0f766e;
  classDef sysPublish fill:#f1f5f9,stroke:#0e7490,stroke-width:1.5px,color:#0e7490;

  class signals,rank,fold,stream,lead,subject,covered,age,page stage;
  class plan sysIngest;
  class assemble sysPublish;
```

**Three things the picture is deliberate about.** The fold runs before both
orders, because it decides which story of a group a reader meets at all. The
stream reads no clock - the same day placed again at a later hour would
re-order a block somebody has already read. And the block reads one, because it
is the only order taken across the whole day and so the only place a story found
in an earlier run is ever weighed against one found in a later run.

### The weighted score that chooses the leading block

When `assemble.top_stories_api.enabled` is true, Digest assembly sends the
day's placed items, cluster signals from `services/cluster-stories`, active
watchlist entries and selection policy to the local TypeScript service
(`services/top-stories`, bound to `listeners.top-stories` in
`config/hono-server.json`). The request carries each recorded section, or the
recorded desk then feed cohort for a legacy item. An unsectioned item can lead
on a real signal, but does not consume a section slot or get a section
fallback. All other caps and the rank signal are unchanged. Each assemble
run that selects leads records one
`SelectedTopStoryRow` per lead (keyed by `(date, run_id, position)`, carrying
the five score terms, the two newsroom counts, `age_hours` and
`primary_subject_id`, with zero rows on zero-lead runs, a legacy desk only for
legacy items, and no untrusted prose) under
`state/raw/top-stories/selected-top-stories/`. A run that performs selection
records one `SelectionRunRow` (keyed by `(date, run_id)`, carrying funnel,
multi-outlet recall, closed refusal, overflow, and cap-tax boundary metrics on
API runs, or always-known counts with null API fields on historical `fallback-legacy`
rows) under `state/raw/top-stories/selection-runs/`
([state-ledgers.md](../contracts/state-ledgers.md)). Both shapes are enforced by
their TypeScript Zod schemas. Disabling `assemble.top_stories_api.enabled`
leaves the lead block empty. The score is a weighted sum of five parts, each
from 0 to 1, so it runs from 0 to 1.

Assemble reads the five weights, `lead_full_newsrooms`, the multi-outlet floor
and the minimum summary length only from `ui` in
[`config/idhazh.json`](../../../config/idhazh.json).
The digest renders the chosen leads without scoring them, so
`config/appearance.json` does not set these knobs. Each lead reaches the
digest day with its sentence, the claim the sentence makes (`reason_kind`) and,
for `shared-subject` and `watchlist` only, the watched subject it names
(`reason_subject`), so a page can tag a story without parsing the sentence. A
day published before these were recorded reads as unknown.

| Part | Knob | Ships at | What it is |
| --- | --- | ---: | --- |
| Reach | `ui.lead_reach_weight`, `ui.lead_full_newsrooms` | 0.35, 20 | Newsrooms on the story today and on the last earlier day it ran, on a log scale that fills at `lead_full_newsrooms` |
| Today | `ui.lead_today_weight` | 0.25 | Newsrooms on today's group, on the same scale |
| Freshness | `ui.lead_freshness_weight` | 0.15 | The freshness curve read on the newest report in today's group; [placement.md](../../concepts/placement.md) owns the curve and its `placement.freshness_*` knobs |
| Article | `ui.lead_article_weight` | 0.15 | The share of the other stories that could lead whose `rank_score` is below this one |
| Watched | `ui.lead_watched_weight` | 0.10 | 1 where distinct feeds naming one watched subject reach `ui.lead_cluster_floor`, else 0; see the [shared-subject rule](../sources/discovery.md#a-second-order-over-the-same-day-the-leading-stories) |

**The five weights must add to 1.** Each part runs from 0 to 1, so that keeps
every score on 0 to 1 and lets a weight read as the most its part can be worth.
Config loading refuses weights that do not add to 1.

**Age is one part among five, not a multiplier.** It can add at most its
weight, so it separates stories that are close on the other parts and cannot by
itself lift a one-newsroom story over a widely carried one.

The default weights were chosen by replaying published days through the Top
stories service. The score's formula, and why each part is shaped as it is, are
in [the discovery page](../sources/discovery.md#a-second-order-over-the-same-day-the-leading-stories).

## Legacy feed cohorts explain what ran

Each entry of `verticals` on the committed day carries three more fields since
2026-09-02. The planning step of that time already computed all three and published
none of them, so the reading page could not say why a
topic was thin. A run recorded now plans no feed cohort, so it adds none of the three.

| Field | What it says | What it is not |
| --- | --- | --- |
| `considered` | Distinct addresses our feeds offered that vertical, less what the day had already published or already failed on. | **Not an upper bound on `count`.** Each run counts its own pool and the day's stories accumulate across runs, so a five-run day can publish more than any one run considered. |
| `too_old` | How many of those were past the age ceiling the plan applied. | Not a failure. The age gate working is what this counts. |
| `below_feed_floor` | Some run today found fewer feeds it was allowed to ask than the vertical's floor, so that run planned nothing for it. | Not a reader-facing fact. It is published for the operator surfaces and no reading page draws a sentence from it. |

**The three arrive together or not at all**, and the contract refuses an entry
holding two of them. A day published before 2026-09-02 carries none, and absent
reads as unknown rather than zero - a `0` for `considered` would say the feeds
offered a topic nothing on a day that published 216 stories from it.

**Each field is the strongest any run of the day recorded, never the sum.**
`mergeVerticalRef` in the
[day fold](../../../backend/digest-publication/src/fold-digest-fragments-into-day.ts)
owns that rule. A later run drops what the day has already
published before it counts anything, so it sees a smaller pool of the same
back-catalogue stories - and adding the runs would print a number the feeds
never offered. A vertical this run did not plan keeps what an earlier run said
about it, which is how one retired from `config/taxonomy.json` mid-day keeps the
explanation under stories it already published.

**All three are vertical facts, and that is why they sit beside `count`.**
Collection is per feed and a feed declares a vertical, so the only number they
can honestly be weighed against is the vertical's own.

### Two words, and a count for each

Since 2026-09-12 the payload separates where a story came from and where it is
read. `DigestItem.vertical` is the word the carrying feed declares about itself
and is what `item_id` is addressed from; `DigestItem.desk` is where the day
published the story. Both take an id out of the same `verticals` list in
`config/taxonomy.json`, and `desk` is null until something reads the article - a
page falls back to the vertical, and a null is never read as a desk of its own.
Nothing fills it today.

| Number | Counts | Read it when |
| --- | --- | --- |
| `count` | Stories whose carrying feed declares this vertical. | Weighing against another vertical fact - `considered` or `too_old`. |
| `desk_count` | Stories the day publishes under this name. | Anything a reader sees: a pill, a heading, a total, whether the topic route is here at all. |

`frontend/src/lib/day-shape.ts` holds the one reader for each - `deskOf(item)`
and `deskCount(ref)` - so the filter, the heading and the pill cannot come to
disagree. Every day published before 2026-09-12 carries neither field, which is
exactly the fallback case: 22 days, 106 topic entries and 8,922 items, measured
2026-09-12.

**A day lists every name either word uses.** A relabelled story owes two
entries: the vertical needs one because `count` is a statement about its feeds,
and the desk needs one because the page draws a heading, a pill and a route from
it. The entry a reader draws nothing under carries `desk_count` of 0, and
`DigestList.svelte` does not draw a pill for it - a pill is a way in, and one
leading to an empty room is a dead end.

**Both counts include a story the duplicate pass grouped behind another** - that
pass unpublishes nothing, so neither number is what the default view happens to
draw.

**A story is never moved onto a topic that will not render.** A vertical below
its feed floor plans nothing, so `rank.desk_of` sends a story relabelled onto
that name back to the word its feed declared. Without it the page would draw a
heading the same day's payload flags as having planned nothing.

**The sentence lives under the topic panel and outside it.** `FilterBar.svelte`
draws it, for the active topic only, as a sibling of the panel rather than a
third child. At 1024px and up that panel is one nowrap band so it is cheap
enough to stick; a third child would be squeezed in beside the pills. It belongs
under the panel anyway - a fact about the topic rather than a control, read once
and then scrolled away. The rule that decides whether it draws at all is
`deskShortfall` in `frontend/src/lib/day-shape.ts`, which is pure and is tested
in Node, because the canary day has one busy topic and a rule about a healthy
one needs a second.

The copy, its three clauses and where the threshold lives are in
[../../concepts/digest.md](../../concepts/digest.md#a-thin-desk-says-what-did-not-run).

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| Re-ranking a day on a later run | Contradicts the memory of a reader who already read it. A day is published five times and run 4 can score higher than anything run 1 found, so one sort over the combined day moves a story a reader read at breakfast down the page at lunchtime. |
| Reading a clock in the stream's own order | The same day placed again at a later hour would re-order a block somebody has already read. Only the leading block reads one, because it is the only order taken across the whole day. |
| Age as a multiplier on the whole leading score | It shrinks every other part as a story ages, so the parts no longer add up to the score and a score has no fixed scale to compare across runs. |
| Leading weights that need not add to 1 | The score would have no fixed range, two days could not be compared, and a weight would not say how much its part can be worth. |
| A linear count of newsrooms in the leading score | One very large story would set the scale for every other, and the twentieth newsroom would move a story as much as the second. |
| Adding a day's runs together for `considered`, `too_old` or `below_feed_floor` | A later run drops what the day has already published before it counts anything, so it sees a smaller pool of the same stories - and adding the runs would print a number the feeds never offered. |
| A pill for a desk with a `desk_count` of 0 | A pill is a way in, and one leading to an empty room is a dead end. |

## See also

- [layout.md](layout.md) - where the payload sits, and what a reader's address looks like.
- [what-a-published-item-says-about-itself.md](what-a-published-item-says-about-itself.md) - `rank_score` and the four fields beside it.
- [autotune-content-similarity.md](autotune-content-similarity.md) - the fold that runs before both orders.
- [autotune-story-prominence.md](autotune-story-prominence.md) - **every weight in the leading block above is a number a person chose, and nothing re-reads it.** That page is where a fitted version would be argued; it is a stub today.
- [../../concepts/placement.md](../../concepts/placement.md) - the one order this payload carries, and the freshness curve the freshness part comes off.
- [../../concepts/digest.md](../../concepts/digest.md#a-thin-desk-says-what-did-not-run) - what the thin-desk sentence says.
- [../sources/discovery.md](../sources/discovery.md) - where `rank_score` is computed.
- [how-a-day-page-is-arranged.md](how-a-day-page-is-arranged.md) - where the block and the stream are drawn.
