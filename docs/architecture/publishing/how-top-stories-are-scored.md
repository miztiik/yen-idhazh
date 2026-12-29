# How top stories are scored

**Last Updated**: 2026-12-29

Which stories lead a day, in what order, and why those? The day's stream holds
every story; the Top stories block picks at most five of them. This page is the
one definition of that pick. The same rules as interactive pages:
[Top stories, explained](../../concepts/top-stories/index.html), opened in a
browser from a checkout.

## From articles to the block

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  group["cluster-stories groups reports into stories<br/>and counts each story's newsrooms"]
  gates{"May it lead?"}
  stream["stays in the stream only"]
  score["top-stories scores it<br/>five weighted parts, 0 to 1"]
  caps{"A free seat<br/>under the variety caps?"}
  block["leads in the day file"]
  rows[("selected-top-stories<br/>and selection-runs rows")]

  group --> gates
  gates -->|no| stream
  gates -->|yes| score
  score --> caps
  caps -->|no| stream
  caps -->|yes| block
  block --> rows

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef decision fill:#ecfeff,stroke:#0e7490,stroke-width:1.5px,color:#164e63;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  class group,score,block,stream stage;
  class gates,caps decision;
  class rows ledger;
```

`services/cluster-stories` calls `services/top-stories` over loopback
(`POST /api/<version>/select-top-stories`, bound to `listeners.top-stories` in
`config/hono-server.json`) during `assemble-story-day`, when
`assemble.top_stories_api.enabled` is true, and fails fast on transport, contract
or item-identity errors. Disabling it leaves the block empty. The block is
chosen again on every run, across the whole day; the stream's order never moves
and a story that does not lead is still in the stream.

## Who can lead

Six rules run before any score. A story is left out when:

- its summary's confidence band is `low`;
- it is `truncated`;
- its `time_source` is not the feed;
- it is a folded member (`same_story_as` set) - the group's kept story stands for it;
- its title or summary holds no readable words;
- its group collapsed into boilerplate: three or more outlets whose summaries
  are one identical text, shorter than `ui.lead_cluster_min_summary_words` or at
  `centroid_mean_cosine >= 0.999`.

A group's kept story is a lead-eligible telling when there is one
([`summarizeStoryClusters`](../../../services/cluster-stories/src/summarize-story-clusters.ts)),
so a `low`-band article cannot hide a widely carried story.

Then the story needs something true to say. The first that holds is its reason,
recorded as `reason_kind`; the sentences a reader sees are on
[the digest page](../../concepts/digest.md#the-days-leading-stories).

| `reason_kind` | Holds when |
| --- | --- |
| `multi-outlet-cluster` | `story_newsrooms` reaches `ui.lead_multi_outlet_floor` (3) |
| `shared-subject` | `ui.lead_cluster_floor` (3) distinct feeds name one watched subject in their titles today |
| `watchlist` | its title names a watched subject |
| `carried-by` | the same report reached us through two or more feeds |
| `desk-fallback` | it has the highest `rank_score` in its section |

A story with none of them does not lead. Article kind never gates the block.
Several stories from one feed count once towards `lead_cluster_floor`.

## Counting newsrooms

A **newsroom** is a feed's `publisher_id` in `config/sources.json`, or the feed
itself where it has none, so two feeds of one publisher count once.

- `newsrooms_today`: the newsrooms on today's group.
- `story_newsrooms`: today's group together with the whole story on the last
  earlier day it ran, each newsroom once. Cards show it as
  "16 newsrooms - 8 today".

`services/cluster-stories` counts both, passes them to `services/top-stories`
and writes `story_newsrooms` on the day's kept story
([how the earlier day is found](../cluster-stories.md#newsrooms-on-the-previous-day)).
A story in no group is one newsroom.

## The score

```
score = lead_reach_weight     * reach
      + lead_today_weight     * today
      + lead_freshness_weight * freshness
      + lead_article_weight   * article
      + lead_watched_weight   * watched
```

Every part runs from 0 to 1. Each weight runs from 0 to 1 and the five must add
to 1, which config loading checks, so every score runs from 0 to 1 and a weight
reads as the most its part can be worth. The highest score leads.

| Part | Reads | Becomes 0 to 1 by | Weight (default) |
| --- | --- | --- | --- |
| `reach` | `story_newsrooms` | `min(1, ln(n) / ln(ui.lead_full_newsrooms))` | `ui.lead_reach_weight` (0.35) |
| `today` | `newsrooms_today` | the same scale | `ui.lead_today_weight` (0.25) |
| `freshness` | the age of the newest report in today's group | the [freshness curve](../../concepts/placement.md#the-leading-scores-freshness-curve): 1 for 6 hours, half at 30 | `ui.lead_freshness_weight` (0.15) |
| `article` | the kept article's `rank_score` | the share of the other candidates whose score is lower; 1 if there is no other, 0 with no score | `ui.lead_article_weight` (0.15) |
| `watched` | a watched subject that qualifies (the `shared-subject` rule above) | 1 or 0 | `ui.lead_watched_weight` (0.10) |

On the newsroom scale, with `ui.lead_full_newsrooms` at 20:

| Newsrooms | 1 | 3 | 5 | 8 | 10 | 16 | 20 or more |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Share | 0 | 0.37 | 0.54 | 0.69 | 0.77 | 0.93 | 1 |

**A worked example**, for a made-up story: 16 newsrooms over two days, 8 today,
newest report an hour old, an article beating 70% of the candidates, no watched
subject.

| Part | Share | Times weight | Points |
| --- | --- | --- | --- |
| reach | 0.93 | 0.35 | 0.324 |
| today | 0.69 | 0.25 | 0.174 |
| freshness | 1.00 | 0.15 | 0.150 |
| article | 0.70 | 0.15 | 0.105 |
| watched | 0 | 0.10 | 0 |
| **score** | | | **0.75** |

## Filling the five seats

Candidates are walked from the highest score down. Ties go to the higher
`carried_by`, then `high` before `medium`, then the newer story, then the lower
`item_id`, which comes from the address and cannot be gamed. A candidate takes a
seat unless a cap refuses it:

| Cap | Default |
| --- | --- |
| Seats in the block (`ui.leading_stories`) | 5 |
| Stories per section (`ui.leading_per_desk`); an unsectioned story takes no section seat | 2 |
| Stories per feed (`source_id`) | 1 |
| Stories per group | 1 |
| Stories per watched subject | 1 |
| Stories headlined the previous day, ahead of today's (`ui.lead_max_yesterday`) | 1 |

A story set aside by the previous-day cap fills a seat only if the walk ends with
the block short, under the other caps, so it never displaces a story dated today.
Below `ui.leading_min` (3) the block does not render: four real leads beat five
with one filler. The build log's `from_yesterday` counts the previous-day leads.

**Whether the block fills is a question for a finished day.** A day is built up
over several runs, so the newest day on disk is often too small for any cap to
act. `selection-runs` rows record how many stories were eligible, chosen and
refused under each rule, so a thin day and a cap can be told apart.

## What each lead records

- In the day file: `reason` (the sentence), `reason_kind`, `reason_subject` (the
  watched subject a `shared-subject` or `watchlist` reason names) and
  `first_led_at`, the instant it first led. `earlier_leads` lists the stories
  that led earlier in the day, newest drop-out first, read from the previous
  version of the same day file only. A story keeps its `first_led_at` when
  another of its articles takes the seat.
- In `state/raw/top-stories/selected-top-stories/`, one row per lead per run: the
  score, its five parts, both newsroom counts, `age_hours` and
  `primary_subject_id`. No article text, and no row on a run with no leads.
- In `state/raw/top-stories/selection-runs/`, one row per run: how many stories
  were eligible, chosen and refused under each rule
  ([state-ledgers.md](../contracts/state-ledgers.md)).

The [console](console.md) reads both and never mixes these 0-to-1 scores with
older, unbounded ones.

## Settings

The pipeline reads every knob from [`config/idhazh.json`](../../../config/idhazh.json);
the page draws the leads it is handed and re-decides nothing.

| Knob | Default | What it sets |
| --- | ---: | --- |
| `ui.lead_reach_weight` | 0.35 | weight of newsrooms over two days |
| `ui.lead_today_weight` | 0.25 | weight of newsrooms today |
| `ui.lead_freshness_weight` | 0.15 | weight of freshness |
| `ui.lead_article_weight` | 0.15 | weight of the article's score |
| `ui.lead_watched_weight` | 0.10 | weight of a watched subject |
| `ui.lead_full_newsrooms` | 20 | newsrooms at which a newsroom part is full |
| `ui.lead_multi_outlet_floor` | 3 | newsrooms before coverage is the reason |
| `ui.lead_cluster_floor` | 3 | feeds naming a subject before it qualifies |
| `ui.lead_cluster_min_summary_words` | 10 | the boilerplate guard |
| `ui.leading_stories` / `ui.leading_min` / `ui.leading_per_desk` | 5 / 3 / 2 | seats, fewest to show, per section |
| `ui.lead_max_yesterday` | 1 | previous-day seats ahead of today's |
| `placement.freshness_offset_hours` / `_scale_hours` / `_decay_at_scale` | 6 / 24 / 0.5 | the freshness curve |

The explainer pages use these defaults;
`services/top-stories/test/explain-top-stories.test.ts` fails when their math or
defaults drift from the selector's.

## Design rationale

**A sum of parts that each run from 0 to 1.** A sum that mixes an unbounded saved
score with bonuses, then scales the total by age, puts every day on its own
scale, so a weight means something different each time. With each part on 0 to 1
and weights that add to 1, a score means the same thing on any day and each
weight is the most its part can be worth. Age is one part, not a multiplier: a
multiplier would silently shrink every other part, and as a part it can only
separate stories close on the rest.

**The article part is a share, not the saved score.** `rank_score` moves with how
a day was planned, so a fixed divisor would squash a day's stories into a narrow
band, and dividing by the day's largest value would let one outlier press every
other toward 0. The share of candidates with a lower score is 0 to 1 by
construction and moves only when the order moves.

**Two days of newsrooms.** A story that broke yesterday and is still being
reported today has been carried by more newsrooms than today's group shows, so
reach counts the last earlier day too - the same day `newsrooms_previous_day`
counts. `today` and `freshness` still read today alone, so a story newsrooms
stopped adding to does not lead on yesterday's numbers, and only one earlier day
counts, so a week-long story does not collect a week of newsrooms.

**The watched part is a step, not a ramp.** A qualifying subject earns the whole
weight and anything else earns none: nothing measured supports a shape between
them. A title naming two running subjects is not twice the story, so it earns
once. Lens overlap earns nothing: within a section it would restate the
per-section cap, and the plan already pays under-carried lenses.

The title, never the body or fetched text: the matcher reads words we wrote and
may only emit a subject the committed watchlist already holds, so a hostile page
can win a tag we already publish and can never mint one.

**The subject cap is the one that is not obvious.** A running story crosses
sections and feeds, so those caps do not bound it, and three of five seats could
be one story. The section cap matters more than it looks: most of the committed
watchlist is technology companies, so the watched part favours the AI and
business sections and that cap is what holds it.

The default weights were chosen by replaying published days through the selector.
A signal's firing rate prices it but does not set its weight: what a weight buys
depends on the gaps between a day's scores. Raising `lead_cluster_floor` costs a
few stories a week and buys a stronger claim.

### Why a shared subject is worth less than a second carrier

With the default weights a second newsroom on today's group adds about 0.14,
reach and today together, and a qualifying watched subject adds 0.10. So of two
otherwise equal stories, the one two newsrooms carried leads the one that only
names a watched subject. The weights enforce that order, not this sentence:
moving them means checking it again.

### Why yesterday's stories fill a short block instead of being refused

The previous-day cap exists so the block leads with today's stories, but alone it
removed the whole block in the first hours of a UTC day, when almost every story
the feeds carry is still dated to the day before. Measured 2026-11-16 by
replaying the committed config over the first published payload of each of the
27 days from 2026-10-21: 8 had no block. With the fill, every one of those 8 gets
a full block and 15 of the 27 change in all, while the 25 finished days from
2026-10-22 to 2026-11-15 each still ended on five leads, none dated to the day
before. The cost is age: of the 35 previous-day leads on those 8 payloads, 2 were
over 12 hours old at build time and the oldest was 16.9.

## Rejected alternatives

| Option | Why rejected |
| --- | --- |
| Weights that need not add to 1 | The score would have no fixed range, two days could not be compared, and a weight would not say how much its part can be worth. |
| Age as a multiplier on the whole score | The parts would no longer add up to the score, and it would have no fixed scale to compare across runs. |
| A linear count of newsrooms | One very large story would set the scale for all others, and the twentieth newsroom would move a story as much as the second. |
| Raising `ui.lead_max_yesterday` or lowering `ui.leading_min` instead of the fill | Raising lets yesterday's stories outrank today's on every run; lowering fixes only some empty days, with a two-story block. |

## See also

- [../../concepts/digest.md](../../concepts/digest.md#the-days-leading-stories) - what the block is for a reader.
- [how-a-day-is-ordered-and-what-each-desk-published.md](how-a-day-is-ordered-and-what-each-desk-published.md) - the stream's order beside this one.
- [../cluster-stories.md](../cluster-stories.md) - how reports become one story.
- [../sources/discovery.md](../sources/discovery.md) - where `rank_score` comes from.
- [../../concepts/placement.md](../../concepts/placement.md) - the freshness curve and the other placement numbers.
- [autotune-story-prominence.md](autotune-story-prominence.md) - why every weight here is still chosen by hand.
- [../../concepts/top-stories/index.html](../../concepts/top-stories/index.html) - the interactive explainer.
