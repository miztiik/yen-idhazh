# The topic tree

**Last Updated**: 2026-12-27

How does each topic run grow one strict tree of published stories, keep its IDs,
and publish it for the next run? The [topic service](track-topics.md) does the
grouping; the site shows nothing of it yet.

## The tree

| Level | What it holds | Parent |
| --- | --- | --- |
| Story | One published item | Exactly one story cluster |
| Story cluster | Reports of one occurrence, as the [story-cluster service](cluster-stories.md) groups them | Exactly one event |
| Event | One happening followed across days | At most one topic |
| Topic | A broad subject over events | None |

A story's cluster comes from the `story-clusters` ledger rows of the window's
days; a story the service never placed stands alone in a cluster made from its
URL. No rule follows links between members to define an event or a topic.

## How a new story cluster finds its event

A new story in a cluster the tree holds joins that cluster's event. A new cluster
is compared with candidate events: the hybrid search over the kept weeks of
stories, the events' founder and recent vectors, and the events this run made or
changed (`tree.retrieval_candidates`, 15). It joins the closest one that passes
both:

1. **The founder floor.** Cosine to the event's founding story is at least
   `tree.founder_floor` (0.75), so a chain cannot drift away from its start.
2. **Most recent members.** More than half of the newest `tree.recent_members`
   (5) contributions are at `events.link_similarity` (0.88) or above, or at
   `events.anchored_similarity` (0.85) with `events.anchored_shared` (2) names in
   common.

Otherwise it starts its own event. Names come from the digest job's
[story facts](track-topics.md#story-facts-from-the-digest-job), and from the
headline and summary for a story without them.

**A fitted scorer replaces the second rule** once one clears
[its gates](topic-tree-judging.md#the-join-scorer). The founder floor still
holds; above it, the cluster joins the likeliest candidate whose probability
reaches the scorer's cut. It weighs ten measures of the cluster against each
candidate:

| Measure | What it reads |
| --- | --- |
| `founder_similarity`, `similarity`, `member_similarity` | Cosine of the cluster's centre to the founding story and to the event's centre, and its mean over the contributions |
| `term_similarity` | TF-IDF cosine of their words and names |
| `shared_entity_weight` | Share of the cluster's names, rarer ones counting more, that the event holds |
| `place_match`, `time_overlap` | Whether their places and action days meet, from the story facts |
| `publication_gap_hours`, `silence_ratio` | Hours since the event's newest report, and ln(1 + that silence / the event's fading time) |
| `margin` | Its centre similarity less the best other candidate's |

A join is weighed by its centre similarity, or by the scorer's probability, and
names the rule or scorer version that weighed it.

A story whose text, or whose complete full-text fingerprint, its event already
holds is kept but adds no vote: it moves no centre and no recent member.

## Links between story clusters

Story clusters that share names and mean alike are linked, within one event or
across events. Each run picks links for every story cluster it changed, at most
`tree.edge_fanout` (3) a cluster, from its own event's clusters, the events the
search finds near it and those a published earlier telling connects to it. A
pair qualifies only with a shared name and meaning vectors at
`tree.relation_floor` (0.70) cosine or more.

| Kind | When | Direction |
| --- | --- | --- |
| `follows` | Action days, leaving out planned and denied actions, or a published earlier telling put one after the other, neither contradicts the other, and the link closes no cycle | Later to earlier |
| `related` | Any other qualifying pair | None |

Only `follows` links form a thread. A link's weight is the rarity-weighted
overlap of the two clusters' names, never a join score; it also keeps both
cosines, the shared names, the time gap and what set its order. A run checks
again every link of a cluster it changed, so a split or merge never copies one:
a link that no longer holds is retired, and one to a cluster that has left the
hot state stays. Each new or retired link is a `follow`, `relate` or `retract`
change.

## IDs

An event or topic ID is made once, from its first member and the snapshot the run
loaded, and never changes. A retry from the same snapshot makes the same IDs, and
a merged ID never comes back.

| What happens | Effect |
| --- | --- |
| The service merges clusters | The emptied cluster becomes an alias of the one that took most of its stories; an event left empty becomes an alias of the event that took them |
| The service splits a cluster | The part it names anew is linked like any new cluster, after its old event is rebuilt without it |
| The service renames a cluster | The new ID takes the old one's place in the same event |
| A full fit regroups events | Each saved topic's ID goes to the new group sharing most of its events; a saved topic left without one, whose events moved into another, becomes that topic's alias; a group that takes no ID is a new topic, recorded as split from the topic most of its events had |

An event's name is its founding cluster's headline until a digest headline names
it, and it keeps that name while enough of the stories it was named after stay
(`cadence.label_reuse_overlap`). Every join, move, merge, split, rename and
retraction is one [tree change](../../packages/common-contracts/src/schemas/tree-change.schema.ts)
in the snapshot it describes.

## Topics over events

| When | What happens |
| --- | --- |
| Every run | A new event joins the saved topic whose centre is closest, above that topic's own cut-off |
| Every run without a fit | The events in no topic are clustered again; a cluster becomes a topic only when it holds an event no fit has weighed |
| Weekly, a new recipe or setting, drift, or a first run | [The topic method](track-topics.md#the-topic-method) clusters one vector per event: the mean of its contributions' topic vectors |

## The state

Each run loads the newest snapshot of the `topic-state` release through
[persist-state](../reference/persist-state-api.md), grows it in the job's own
[graph](../reference/store-graph-api.md) and
[vector](../reference/store-vectors-api.md) stores, and publishes the next one.

| Kept | Holds |
| --- | --- |
| `graph.sqlite` | The tree, its aliases and the last `tree.change_retention_days` of changes |
| Change files | Every change, one file a month for `tree.change_months` |
| Weekly story tables | Each story's text, meaning vector and story facts, without the evidence sentence |
| `events` and `clusters` tables | Each event's founder, recent and summed vectors, topic vector and signature; each cluster's mean where an event holds two or more |
| `replay.tar` | The vectors of the [frozen judging windows](topic-tree-judging.md#frozen-windows-and-trials), so no run encodes them again |

The publish is the only commit point. A run whose tree breaks a rule publishes
nothing, and a publish refused because another run published first grows the
tree again from that snapshot. An empty release fails the run unless the
workflow's `empty_start` input is set. A changed encoder recipe embeds the tree
again and keeps every ID.

Release assets are public, so a snapshot holds no sentence copied from an
article.

## Design rationale

**Events are anchored on their founder.** A founder floor below the recent-member
bar still admits late developments, while a chain that only resembles its latest
link starts a new event.

**Most recent members, not all of them.** Day one and day ten of one story
differ, so requiring every member would split one event.

**The founder floor stays under the scorer.** Drift builds join by join, and a
scorer adds up evidence, so names or words a page can stuff could outvote a weak
resemblance to the founder.

**A link needs a shared name.** Reports of different places can read alike, and
a same-event score is not relation strength, so nothing is linked just to fill
the fan-out.

**A nightly pass needs a new event.** Clustering the events a full fit left out
on their own would turn its noise into topics, and a second run on the same days
would change the tree.

**IDs are anchored on the first member.** Deriving them from the earliest current
member would rename an event whenever a late report arrived.

## See also

- [Topics, events and consolidated digests](track-topics.md)
- [Judging the topic tree](topic-tree-judging.md)
- [Persist-state API](../reference/persist-state-api.md)
