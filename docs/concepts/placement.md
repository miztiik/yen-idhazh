# Placement

**Last Updated**: 2026-12-25

How admitted stories are ordered and filed in a published day.

## Why this story is above that one

The [TypeScript planner](../architecture/sources/feed-curation.md#fixed-score-preparation)
owns current selection. Placement does not admit or remove articles. It keeps
the verified order for current items and applies the
[legacy placement rules](../../backend/digest-publication/src/place-legacy-digest-items.ts)
to old run blocks using their recorded scores.

### The numeric controls and where they live

These are lead-order controls, not admission rules.

| What it measures | Where the number lives |
| --- | --- |
| A subject several sources named, in the leading block | `ui.lead_shared_subject_weight` |
| Sources that have to name it before it counts | `ui.lead_cluster_floor` |
| How much of a lead's score the selection number is | `ui.lead_rank_weight` |
| What each other source carrying the story adds | `ui.lead_also_covered_weight` |
| Hours a leading story keeps its full score before age counts | `placement.freshness_offset_hours` |
| Hours past that at which it reaches the share below | `placement.freshness_scale_hours` |
| Score share retained at that age | `placement.freshness_decay_at_scale` |

## One order inside what a run added

For a legacy run, sort its stories by recorded `rank_score` descending, then
story time, then address. A missing score sorts last rather than becoming zero.
For a current run, keep the order delivered by the verified selection.

Keep run blocks in publication order. `introduced_by_run` must never decrease down the day's items. Sorting the whole day would move stories a reader had already read, so sorting and head constraints apply within each run's block.

The leading block is separate. Assemble chooses it across the finished day and may refresh it each run without reordering the stream. It combines the selection score with shared-subject and coverage signals, then applies the story's current age. [The published order](../architecture/publishing/how-a-day-is-ordered-and-what-each-desk-published.md#the-weighted-score-that-chooses-the-leading-block) owns that formula.

### The leading score's Gaussian age multiplier

[`compute-freshness.ts`](../../services/top-stories/src/compute-freshness.ts) applies
a Gaussian curve with a flat shoulder. Age is the hours from the item's
`published_at` to the run's `generated_at`, both UTC. The leading block is chosen
during backend assembly; a browser reads those stored leads and does not choose
them again from its own clock.

Inside `freshness_offset_hours` the multiplier is exactly 1.0. Past that offset,
the calculation is:

```text
past_offset = age_hours - freshness_offset_hours
sigma_squared = -(freshness_scale_hours * freshness_scale_hours)
                / (2 * log(freshness_decay_at_scale))
multiplier = exp(-(past_offset * past_offset) / (2 * sigma_squared))
```

At `freshness_scale_hours` past the offset, the multiplier equals
`freshness_decay_at_scale`. With the committed settings, a story keeps its full
score for six hours and half its score at thirty hours old. The curve approaches
zero; it has no finite cutoff. A missing date or a future date receives 1.0.
Setting `freshness_decay_at_scale` to 1.0 disables the curve exactly.

Age multiplies the weighted leading score; it is not an added bonus. It changes
neither grouping nor the fixed story stream.
[select-top-stories.test.ts](../../services/top-stories/test/select-top-stories.test.ts)
checks the shoulder, a missing date and the point where the score halves, and that
later assembly can change the leads without changing the stored rank scores.

## The frame, and the three things it may never do

On legacy runs the frame spreads the first stories across desks and feeds.

| Knob | Value | Meaning |
| --- | ---: | --- |
| `placement.head_items` | 20 | Number of first slots governed by the frame |
| `placement.max_desk_in_head` | 5 | Maximum slots one desk normally takes there |
| `placement.head_no_repeat` | 10 | First slots in which a feed should not repeat |

- A cap displaces a story within the block; it never drops it or shortens the list.
- The first slot remains the ranker's first pick.
- If the constraints cannot fill the head, admit the best held story. A single-desk block keeps the score's order.

Count the desk the reader sees: the article's classified desk when available, otherwise its feed's vertical.

## What a desk may not fall below, and may not rise above

Desk floors and ceilings live in `config/taxonomy.json`. A floor is a story count; a ceiling is a share of the day. Refiling runs over the whole day, not just the head.

- Refile only stories already admitted to this day. Do not bypass a gate or borrow from a previous day.
- Do not send a story to a desk that this run will not render.
- Do not take a donor desk below its own floor to fill another.
- If a desk cannot be filled, leave it thin and retain the reason in the day's record.
- If a ceiling has no eligible destination, leave the story where it is. Never shorten the day to meet a share.

### A story's second desk, and where the overflow goes

A story may have one eligible second desk. Use the article's classification, with the source desk as the fallback where applicable. The second desk must differ from the filed desk and must be available in this run.

Cross-filing changes the desk assignment, not the story count. The story appears once in the stream. Without eligible alternate assignments, the bounds cannot force redistribution.

### What the number on a pill promises

A desk pill counts exactly the set its page lists. The current set is stories filed under that desk, not every secondary association. Change the count and the page's filter together.

## Design rationale

Stable run blocks preserve a reader's place. A separate leading block can still surface the day's strongest current stories. Diversity constraints reorder rather than delete, so presentation rules cannot silently reduce coverage. Desk floors use counts because a section needs enough stories to be useful; ceilings use shares because crowding depends on the size of the day.

## See also

- [../architecture/sources/discovery.md](../architecture/sources/discovery.md) - scoring and candidate selection.
- [../architecture/sources/freshness.md](../architecture/sources/freshness.md) - admission by age.
- [../architecture/publishing/how-a-day-is-ordered-and-what-each-desk-published.md](../architecture/publishing/how-a-day-is-ordered-and-what-each-desk-published.md) - published order and leading stories.
- [../how-to/run-the-gates.md](../how-to/run-the-gates.md) - verification.
