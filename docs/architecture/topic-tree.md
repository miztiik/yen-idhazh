# The topic tree

**Last Updated**: 2026-12-29

How does each topic run grow one strict tree of published stories, keep its IDs,
and publish it for the next run? The [topic service](track-topics.md) does the
grouping. The console's [Topics tab](publishing/what-the-topics-tab-draws.md)
draws the tree, and the home page's [hot-topic pill](track-topics.md#hot-topics)
reads it.

## The tree

| Level | What it holds | Parent |
| --- | --- | --- |
| Story | One published item | Exactly one story cluster |
| Story cluster | Reports of one occurrence, as the [story-cluster service](cluster-stories.md) groups them | Exactly one event |
| Event | One happening followed across days | At most one topic, and maybe a [second one](#a-second-topic) |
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
   (5) contributions are at `events.link_similarity` (0.9) or above, or at
   `events.anchored_similarity` (0.85) with `events.anchored_shared` (2) names in
   common.

Otherwise it starts its own event. Names come from each story's headline and
summary, and from its [story facts](track-topics.md#how-a-topic-run-reads-them).
An event that already holds [another edition](#editions-of-a-recurring-series)
of one of the cluster's reports is not a candidate, however alike they read.

**A fitted scorer replaces the second rule** for hot events once one clears
[its gates](topic-tree-judging.md#the-join-scorer). The founder floor still
holds; above it, the cluster joins the likeliest candidate whose probability
reaches the scorer's cut. It weighs ten measures of the cluster against each
candidate:

| Measure | What it reads |
| --- | --- |
| `founder_similarity`, `similarity`, `member_similarity` | Cosine of the cluster's centre to the founding story and to the event's centre, and its mean over the contributions |
| `term_similarity` | TF-IDF cosine of their words and names |
| `shared_entity_weight` | Share of the cluster's names, rarer ones counting more, that the event holds |
| `place_match`, `time_overlap` | Whether the countries, and the calendar days, their headlines and summaries state meet |
| `publication_gap_hours`, `silence_ratio` | Hours since the event's newest report, and ln(1 + that silence / the event's [fading time](#how-events-fade-and-come-back)) |
| `margin` | Its centre similarity less the best other candidate's |

The names, places and days are read in one place
(`services/track-topics/src/read-stated-anchors.ts`): names as above, places and
days from each story's headline and summary. A join is weighed by its centre
similarity, or by the scorer's probability, and names the rule or scorer version
that weighed it.

A story whose text its event already holds is kept but adds no vote: it moves no
centre and no recent member.

## Editions of a recurring series

A daily price column, a dated bulletin or a numbered listicle repeats its
headline with new figures or wording, and each edition is a different event. Two
reports are two editions when one publisher filed them on different days, both
headlines name a series (`events.series.series_words`), neither names a casualty
(`events.series.casualty_words`), and one of these holds:

| Sign | Example |
| --- | --- |
| The same words once numbers and dates are set aside, with new counts or dates | "Morning Briefing: Nov. 13" and "Morning Briefing: Nov. 14, 2026" |
| Other words after a shared opening that names the series | "Gold prices fall in Indian cities" and "Gold prices rise across Indian metros" |
| Each states the same number of new counts or readings, and at least `events.series.headline_overlap` (0.4) of the other words are shared | "Mettur Dam water level recorded at 92.01 feet on Wednesday" and "... stands at 92.14 feet" |

A sum of money is never a count or a date: a deal's price or a box-office total
moves as one story develops. Numbers compare by value, so "ten" is "10",
"12,000" is "12000" and "5.50%" is "5.5%". Linking,
[recovery](#how-events-fade-and-come-back) and
[merging](#merging-and-splitting) keep editions apart. Each compares the
founding story and newest members of an event, or a dormant event's founding
story, and reads an older story's headline from its published day.
`events.series: null` turns the rule off.

## Links between story clusters

Story clusters that share names and mean alike are linked, within one event or
across events. Each run picks links for every story cluster it changed, at most
`tree.edge_fanout` (3) a cluster, from its own event's clusters, the events the
search finds near it and those a published earlier telling connects to it. A
pair qualifies only with a shared name and meaning vectors at
`tree.relation_floor` (0.70) cosine or more.

| Kind | When | Direction |
| --- | --- | --- |
| `follows` | A published earlier telling puts one after the other, and the link closes no cycle | Later to earlier |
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
| Reports leave a cluster while new ones join it | The new ones join first, so the cluster keeps its ID; its event is rebuilt without the ones that left |
| The service renames a cluster | The new ID takes the old one's place in the same event |
| A full fit regroups events | Each saved topic's ID goes to the new group sharing most of its events; a saved topic left without one, whose events moved into another, becomes that topic's alias; a group that takes no ID is a new topic, recorded as split from the topic most of its events had |

An event's name is its founding cluster's headline until a digest headline names
it, and it keeps that name while enough of the stories it was named after stay
(`cadence.label_reuse_overlap`). Every join, move, merge, split, rename,
retraction, dormancy and recovery is one [tree change](../../packages/common-contracts/src/schemas/tree-change.schema.ts)
in the snapshot it describes.

## How events fade and come back

After linking, each run measures every event's activity: the sum over its
contributions of `exp(-age / tau)`, age counted from when the story-cluster
service first accepted the story. A copy adds nothing. An event's `tau`, its
fading time, is `tree.tau_median_multiple` (3) times its gap between report days:
its own median, leaning on the tree's median until it has about
`tree.tau_prior_gaps` (3) gaps, kept between `tree.tau_min_days` (1) and
`tree.tau_max_days` (30).

| State | When |
| --- | --- |
| Emerging | Activity has not yet reached `tree.active_enter` (1.5) |
| Active | It reached `active_enter`, and stays until below `tree.active_exit` (0.5) |
| Fading | Below `active_exit` after being active |
| Dormant | Below `tree.dormant_below` (0.05) and silent longer than the larger of `tree.dormant_after_days` (15) and `tree.dormant_after_taus` (3) times `tau`; an event with a story in the run's window never is |

A dormant event leaves the hot state in the same run:

| Kept | Events with `tree.signature_min_contributions` (2) or more contributions | Smaller ones |
| --- | --- | --- |
| Its changes | Yes | Yes |
| A graph stub: name, topic, last report, cold month | For `tree.signature_months` (24) | No |
| A signature: names, frequent words, founding story and its day | For `tree.signature_months` | No |
| Founder and recent-centroid vectors, in a file for its month | For `tree.anchor_months` (12) | No |

A story cluster on a link thread stays as a stub so the link keeps both ends, and
a stub follows its topic or event into a merge.

**Coming back.** Only a new story cluster that no hot event takes looks among the
dormant ones:

1. Search the signatures by the cluster's names and its central story's words.
2. Keep the hits that share a name with the cluster; a cluster or an event with no
   names at all is compared by words alone.
3. Download only the months those hits name. A match older than the months kept,
   or whose month was made under another encoder recipe, is compared with its
   founding story, read from its published day and embedded again.
4. Apply the fixed join rule, even while a
   [scorer](#how-a-new-story-cluster-finds-its-event) joins hot events. The
   founder floor reads the anchor founder; then the recent-member rule reads the
   recent centroid as the members' mean cosine, with the event's
   `tree.recovery_rule_names` (10) most frequent names.

The best event that passes comes back under its ID and topic, its founder
unchanged. A dormant event with no signature starts afresh.

Each run records, in the [topic metrics](track-topics.md#the-topic-metrics), how
many events it brought back and let go and what share of the hot events is in each
state. The console's lineage keeps drawing an event that left the tree for as long
as the view's days reach it.

## Topics over events

| When | What happens |
| --- | --- |
| Every run | A new event joins the saved topic whose centre is closest, above that topic's own cut-off |
| Every map run without a fit | The events in no topic are clustered again; a cluster becomes a topic only when most of its events are ones no fit has weighed |
| Weekly, a new recipe or setting, drift, or a first run | [The topic method](track-topics.md#the-topic-method) clusters one vector per event: the mean of its contributions' topic vectors |

A topic's words weigh each event by its activity, so they follow what is
current. Its name counts events that have gone dormant as still its own.

## A second topic

A topic is the event's parent, but a report can belong to two subjects, such as a
cyber attack on a supermarket chain. An event in a topic may name one more topic
it is **also in**. Navigation, the tree rules, every topic measure and the
hot-topic pill read the parent only.

The second topic is the closest other topic that passes all of:

1. **A real name, and events of its own.** A topic still named by its keywords is
   no subject an event clearly fits, and one of the parent's name says nothing.
2. **Named by a headline.** One headline, the event's or one of its story
   clusters', uses every word of the topic's name
   (`tree.second_topic_name_share`, 1), in any form the
   [name check](track-topics.md#how-a-topic-is-named) accepts.
3. **Close enough to join it.** The event sits at or above the topic's cut-off.

The daily [map run](track-topics.md#running-every-day) chooses every event's
second topic again, after topics have fitted, merged and split. A
[placement run](track-topics.md#after-each-digest-run) chooses it again for the
events it changed. It is kept on the event, not as a tree edge, so it records no
tree change. A second link is rare: the more often headlines say topic names, the
more events have one. The [topic metrics](track-topics.md#the-topic-metrics)
file the share of events in a topic that have one.

## Merging and splitting

After linking, each daily [map run](track-topics.md#running-every-day) checks
again the events and topics that hold a story of its window; a placement run
checks none. It only proposes a change; the graph store holds the proposal until
`tree.merge_split_agreeing_runs` (2) workflow runs have proposed it. A split or a
topic change then applies. An event merge applies only once
[the judge](topic-tree-judging.md#the-questions) has also said the two events'
founding reports tell one happening; until then each run asks that question about
the pair. A run that checks the same events and does not propose it again drops
it. A split's proposal names every story cluster or event that would leave, so
runs agree only on the same split.

**Events.** Average-link clustering (`@gmod/hclust`) of story clusters, whatever
order they arrived in. While a
[join scorer](topic-tree-judging.md#the-join-scorer) is in force, two clusters
score its probability that they report one happening, measured as the linker
does: the later cluster arrives and the earlier one stands as an event of its
own. Otherwise they score their meaning cosine.

| Change | Proposed when | What happens |
| --- | --- | --- |
| Split | Average link keeps a part of the event apart from its founding cluster, at the scorer's cut, or else at `tree.founder_floor` (0.75), and the part's centre is below that floor against the founder | The part becomes a new event, founded by its earliest report; the old event keeps its ID. While a leaving part holds more reports than the founder's part, the whole split waits, since the ID would have to follow it |
| Merge | Two events at most `tree.merge_gap_days` (10) apart, whose founders are at least `founder_floor` alike, whose founding clusters average link puts together, at the scorer's cut, or else at `events.link_similarity` (0.9, with the join rule's lift for shared names), and that hold no [editions of one series](#editions-of-a-recurring-series) | Once the judge confirms the pair, the event with more reports keeps its ID and founder; the other becomes its alias |

A pair is compared for a merge when the two share at least
`tree.merge_shared_names` (1) name that at most `tree.merge_name_max_events` (5)
events use, or a [link](#links-between-story-clusters) joins their story
clusters. Agreed pairs can chain three or more events together. The one with the
most reports keeps its ID and takes only the events that would merge with it on
their own and that the judge confirmed with it; the others stay as they are.

**Topics**, on runs that keep the saved topics:

| Change | Proposed when | What happens |
| --- | --- | --- |
| Merge | Each is the other's nearest centre, and they share at least `tree.topic_shared_terms` (5) of their `tree.topic_term_count` (10) heaviest names, weighed by class TF-IDF | The topic with more events keeps its ID; the other becomes its alias |
| Split | The judge found the odd one out in under `tree.intruder_accuracy_floor` (0.5) of at least `tree.intruder_min_readings` (4) trusted readings, and HDBSCAN with the fit's settings finds two or more groups among its events | The largest group keeps the topic; each other group becomes a new one, except one the merge rule would put straight back into the topic or into another leaving group, which stays |

A changed topic gets a new centre and cut-off; a new one, or one that keeps too
few of the events it was named for, is named from its heaviest names until the
model names it. A full fit never splits a saved topic into parts this merge rule
would join again.

Every merge and split is a tree change with its evidence. The judge is asked
about each event merge and split again after it applies, which gives their
[precision](topic-tree-judging.md#the-scores); a split that moves out clusters a
merge moved in within `tree.reversal_days` (30) counts as a reversal.

## The state

Each run loads the newest snapshot of the state release through
[persist-state](../reference/persist-state-api.md), grows it in the job's own
[graph](../reference/store-graph-api.md) and
[vector](../reference/store-vectors-api.md) stores, and publishes the next one.
The daily map run and the
[placement after each digest run](track-topics.md#after-each-digest-run) both do
so.

| Kept | Holds |
| --- | --- |
| `graph.sqlite` | The tree, its stubs and aliases, pending merge and split proposals, and the last `tree.change_retention_days` of changes |
| Change files | Every change, one file a month for `tree.change_months` |
| Weekly story tables | Each story's text and meaning vector |
| `events` and `clusters` tables | Each hot event's founder, recent and summed vectors, topic vector and signature; each cluster's mean where an event holds two or more |
| `signatures.tar` and `cold-<month>.tar` | What [a dormant event leaves](#how-events-fade-and-come-back); a run downloads a month only when a signature names it or events retire into it |
| `replay.tar` | The vectors and facts of the [frozen judging windows](topic-tree-judging.md#frozen-windows-and-trials), so no run encodes them again and a replay keeps their names |

The publish is the only commit point. A run whose tree breaks a rule publishes
nothing, and a publish refused because another run published first grows the
tree again from that snapshot. An empty release fails the run unless the
workflow's `empty_start` input is set. A changed encoder recipe embeds the tree
again and keeps every ID; only the map run does it.

Release assets are public, so a snapshot holds no sentence or phrase copied from
an article: a signature holds names and single words only, and a story row keeps
of its facts only entity names, the verb's base form, dates, flags and a text
fingerprint.

## Design rationale

**Events are anchored on their founder.** A founder floor below the recent-member
bar still admits late developments, while a chain that only resembles its latest
link starts a new event.

**Live joins are wrong far more often than the labelled replay shows.** Each
labelled set is linked alone, so it holds few of the look-alike reports a 14-day
tree compares. On 2026-12-29, of 40 later joins in the live tree read by eye, 20
were different happenings and 4 unclear, while the replay reads 31 of 294 wrong
joins. Only 1 of those 20 had a founder similarity of 0.90 or more, against 12 of
the 16 right ones. Raising `tree.founder_floor` trades missed joins for wrong
ones on the [labelled pairs](../../corpus/encoder-comparison-1/README.md#event-labels):
from 0.75, wrong joins of 294 and missed joins of 552 are 31 and 102; 0.88 gives
25 and 138; 0.90 gives 20 and 190.

**One parent, at most one more.** A tree keeps every count and merge rule simple.
A second link needs the topic's name in a headline, because a wrong link reads as
a wrong fact and no similarity bar separated right from wrong: topic names are
often narrower than what their events hold, so an event deeper in a topic is a
more general one. On the 2026-12-28 production tree (83 topics, 4,463 events in a
topic), links judged by headline against the topic's name were clearly right for
4 of 72 taken at the 75th percentile of the topic's own events and within 0.01 of
the parent, and for none of 20 at the 90th. With the name in a headline, all 4
links were right, and 27 of 30 sampled events that pass the same test on their
own topic. The hot-topic pill reads the parent alone, so a wrong link cannot pill
a story. A second link stored as a tree edge would break the one-parent rule the
graph store enforces.

**Most recent members, not all of them.** Day one and day ten of one story
differ, so requiring every member would split one event.

**Editions are told apart by headlines.** Two editions of a price column read as
alike as two reports of one event, so no similarity floor separates them. Their
headlines do: a publisher's own template, which is why only one publisher's
headlines are compared, and only those that name a series. Without that, any
developing story whose headline returns with a new figure reads as an edition: a
case count, acres burnt, or two live blogs of one war dated on different days.
A shared opening needs no date or figure, because a price column often states
neither: one gold column had run as a single event of 18 reports over 12 days.
Money is left out because a deal or a box office revises its sum under much the
same headline, and casualty words stay because a protest over prices counts its
dead. On the
[labelled pairs](../../corpus/encoder-comparison-1/README.md#event-labels), the
signs flag ten pairs labelled two events and none labelled one, and the replay
reads 31 of 294 wrong joins against 40 without the rule, with missed joins at 102
of 552 either way. The shared opening and the counted sign each find seven of the
ten, four of them both; the identical template finds none of them, and stays for
date-only series such as a morning briefing, which only it finds.

**The founder floor stays under the scorer.** Drift builds join by join, and a
scorer adds up evidence, so names or words a page can stuff could outvote a weak
resemblance to the founder.

**A link needs a shared name.** Reports of different places can read alike, and
a same-event score is not relation strength, so nothing is linked just to fill
the fan-out.

**A nightly pass needs mostly new events.** Clustering the events a full fit left
out on their own would turn its noise into topics, and a second run on the same
days would change the tree.

**IDs are anchored on the first member.** Deriving them from the earliest current
member would rename an event whenever a late report arrived.

**Report days, not reports, set the rhythm.** Ten outlets reporting one day
measure coverage, so gaps between single reports would hold a big story at the
shortest fading time.

**A dormant event competes only when no hot event passes.** A report joins a
living story first, and a run downloads cold months only for reports that found
no home.

**The fixed rule brings dormant events back.** A judged case shows an event's
member reports, which a dormant event no longer holds, so a scorer is fitted and
gated on hot events alone. A dormant candidate's silence is also far longer than
any it was fitted on.

**The recent centroid reads as a mean cosine.** A centre scores above the average
of its members: five reports 0.85 alike make a report that averages 0.83 with them
read 0.885 against their centre, past a 0.88 floor. A plain mean of unit
vectors gives the average itself at the same size.

**A shared name gates recovery.** Reports of different places can read alike, so a
dormant event sharing no name is left alone. The gate does not bound downloads;
`tree.anchor_months` does.

**Stale months are replaced, not mixed.** Vectors of another recipe cannot be
compared, so retiring into such a month writes it again, and recovery then reads
the founding story.

**A change waits for a second run.** One day's reports can tip a grouping, and a
change made on one run could be undone the next.

**A merge waits for the judge.** Of the 192 merges queued on 2026-12-28, read by
eye, 43 joined one happening, 128 joined different ones and 21 could not be told.
No rule on similarity, shared names or size that kept half of the right merges was
right more than one time in three, and an alias is never taken back. So the merge
rule only decides what is worth asking.

**Founders decide merges and splits.** Average link alone would let a chain of
overlapping reports join two stories that began apart, and a part that only
drifted a little from the founder is still the same story.

**The scorer groups the passes too.** A second score could undo what the scorer
decided at linking for a reason it weighs, such as two different places, so
while it joins, it can veto a merge or a split.

**A fit does not undo a topic merge.** The weekly fit clusters the events again,
so parts of one topic that the merge rule would rejoin stay together.

**A pass never splits what it would merge.** A part that rejoins would be split
off again, without end, leaving a new ID and alias each time.

**Chains do not merge.** An alias is never taken back, and agreed pairs can link
events that began far apart through one between them.

**Average link comes from a library that stays fast.** `@gmod/hclust` caches
nearest neighbours in WebAssembly, so an event with a thousand story clusters
groups in well under a second, and each pair is scored once a run.

## See also

- [Topics, events and consolidated digests](track-topics.md)
- [Judging the topic tree](topic-tree-judging.md)
- [Persist-state API](../reference/persist-state-api.md)
