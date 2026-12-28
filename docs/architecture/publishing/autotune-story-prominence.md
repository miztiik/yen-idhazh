# What decides a story's prominence

**Last Updated**: 2026-12-28

What puts one story above another on the page, and what would make those weights
fit themselves instead of being chosen by hand.

**Status: a stub. Nothing here is built, and no plan builds it yet.** What is
below is the current hand-set state and the shape a fitted version would take.
Anything stated as future is an intention, not a design of record.

## What is hand-set today

The leading block is a weighted sum of five parts, each from 0 to 1, and every
weight in it is a number a person chose.
[how-a-day-is-ordered-and-what-each-desk-published.md](how-a-day-is-ordered-and-what-each-desk-published.md#the-weighted-score-that-chooses-the-leading-block)
owns the table and what each part means; these are the values in
`config/idhazh.json` as this stub is written. The five weights add to 1:

| Knob | Ships at | What it weighs |
| --- | ---: | --- |
| `ui.lead_reach_weight` | 0.35 | newsrooms on the story today and on the last earlier day it ran |
| `ui.lead_today_weight` | 0.25 | newsrooms on the story today |
| `ui.lead_freshness_weight` | 0.15 | the age of the newest report |
| `ui.lead_article_weight` | 0.15 | where the lead article's plan-time score stands among the day's candidates |
| `ui.lead_watched_weight` | 0.10 | a watched subject enough feeds named |
| `placement.freshness_decay_at_scale` | 0.5 | how much age has cost by the scale hour |

## What this page must not claim

**We cannot measure trending, and we cannot measure popularity.** There is no
analytics SDK and `CLAUDE.md` section 9 forbids one, so nothing here knows what
a reader read. What the pipeline knows is how many of **our own feeds** carried a
story and how many named the same entity - a fact about our feed set, never a
claim about the world.

So the honest subject of this page is **prominence**: how high a story sits,
which we choose. A page named for popularity would tell a reader we know
something we do not (`CLAUDE.md` section 0b).

## What would have to be true before a line is fitted

- A signal that is measured rather than chosen, and a written statement of what it is a fact about.
- A judged sample the fit is scored against, in the venue that already exists ([llm-council.md](llm-council.md)).
- A rule for how far the weights may move in a day, because the published order is what a reader sees.

## See also

- [layout.md](layout.md) - where the page order comes from, and the weighted score this page would tune.
- [../../concepts/placement.md](../../concepts/placement.md) - the reading order inside a frame, and the freshness curve.
- [llm-council.md](llm-council.md) - the room a fitted line would be judged in.
- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the one number that already moves on evidence, and the shape any other would copy.
- [../../concepts/config.md](../../concepts/config.md) - what belongs in a knob, and why a hand-set number is not a defect on its own.
