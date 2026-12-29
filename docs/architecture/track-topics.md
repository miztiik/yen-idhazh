# Topics, events and consolidated digests

**Last Updated**: 2026-12-29

How does a window of published stories become topics, events across days and one
consolidated summary per event? The `track-topics` service builds that map. On
the site it feeds the console's [Topics tab](publishing/what-the-topics-tab-draws.md)
and the home page's [hot-topic pill](#hot-topics). The same rules as interactive
pages: [Topics, explained](../concepts/topics/index.html), served by the site
under `/docs/`.

## The hierarchy

| Level | What it holds | How it is formed |
| --- | --- | --- |
| Topic | A broad subject over events | [UMAP and HDBSCAN](#the-topic-method) over one vector per event, named by the local model |
| Event | One happening, followed across days | Story clusters joined by the [founder floor, then the recent-member rule or a fitted scorer](topic-tree.md#how-a-new-story-cluster-finds-its-event) |
| Story cluster | Reports of one occurrence | The [story-cluster service](cluster-stories.md), read from the `story-clusters` ledger |
| Digest | One consolidated summary of an event | The local model, checked against the reports it summarises: the central one, the newest and a spread between |

Each run grows one [strict topic tree](topic-tree.md) with lasting IDs from the
last published snapshot, and maps the window of it.

A repeated story is not dropped as a duplicate. Its reports become the inputs of
one digest, which also says what each report adds and where reports disagree.

## One run

1. **Read** the last `window_days` published days by name, the story clusters
   their days recorded and the map the last run saved, and load the newest state
   snapshot.
2. **Embed** each new story with EmbeddingGemma-2 twice, under the similarity and
   the clustering prefix, through the [job-local text encoder](text-encoder.md).
3. **Link** new story clusters into events, apply the story-cluster service's
   merges, splits and renames, bring back a dormant event a new cluster matches,
   [link related story clusters](topic-tree.md#links-between-story-clusters) and
   let faded events go ([the tree](topic-tree.md)). Then merge or split the
   events that [enough runs agree on](topic-tree.md#merging-and-splitting).
4. **Place** new events into saved topics, then merge or split saved topics.
5. **Fit or update topics** over events ([which run does which](#running-every-day))
   and build the window's map. Then choose each event's
   [second topic](topic-tree.md#a-second-topic).
6. **Publish** the tree, its vectors and changes as the next snapshot.
7. **Name** new topics (below), **digest** new or changed multi-report events
   among the `digests.max_events` widest covered, each from up to
   `digests.max_reports` reports, with the local summary model and ask it
   [why and how](#what-happened-in-each-event) they happened, scoring both with
   the [faithfulness scorer](evaluation/digest-faithfulness.md). The model then
   writes a **briefing** of 3 to 5 sentences from the biggest events.
8. **Score** the map: each name against its topic's centre, then every map check
   against its target, then the [topic metrics](#the-topic-metrics).
9. **Report** ([what it shows](#the-report)).

The score step also draws the night's judge cases and files setting trials, and
the event join floor or topic clustering a trial adopted applies to every later
run ([judging the topic tree](topic-tree-judging.md)).

Steps 1-6 and 8 need the encoder; step 7 needs llama serving. A
[placement run](#after-each-digest-run) takes steps 1 to 4 and 6 only, without
merging or splitting, and ranks [what is hot](#hot-topics).

## Running every day

The `Track topics` workflow runs at 23:30 UTC, after the last digest run of the
day. The next run grows the tree from the published snapshot; the saved map only
hands it the topic names and event digests written since. A run restores that map,
and the joins placement runs made, only from artifacts its own repository's runs
on `main` uploaded, never a fork's.

| Run | When | What happens to topics |
| --- | --- | --- |
| Update | Every day without a fit | Saved topics stay; a new event joins the topic whose centre is closest, above that topic's own cut-off, and unplaced events are clustered again, forming a new topic only where most of them are new |
| Fit | A new tree, another encoder or settings version, 7 days since the last fit, or drift | Clusters every window event again |

Drift means at least 50 new story clusters of which more than 40% fit no topic;
the next run then fits. The day and cluster counts are `cadence` keys of
`config/track-topics.json`; the 40% is the `new_unassigned_share` target in the
[metric registry](../../config/topic-metrics.json).

Topic IDs [follow their events](topic-tree.md#ids), never a model's words. A
saved digest or explanation is reused until its event gains a report or loses one
it read. A new model or prompt writes every name, digest and explanation again; a
new explain prompt writes only the explanations.

## After each digest run

The `Place new stories` workflow
([place-stories.yml](../../.github/workflows/place-stories.yml)) starts when a
`Content refresh` run finishes, so a new story reaches its event and topic the
same day. It loads the newest snapshot, links the new stories into events, places
new events into the saved topics, chooses the changed events'
[second topics](topic-tree.md#a-second-topic), updates event states and publishes
the next snapshot. Of the models, only the text encoder runs.

| Left to Track topics | Why |
| --- | --- |
| Topic fits, names, event digests, why and how, the briefing and judging | They ask the local model or cluster the whole window |
| [Merges and splits](topic-tree.md#merging-and-splitting) | Each waits for two agreeing runs, counted a day apart |
| A changed encoder recipe | It embeds the whole tree again and needs a fit, so a placement run refuses and publishes nothing |

Both workflows share one concurrency group, so only one publishes at a time, with
`queue: max` so no waiting run is dropped. The digest never waits on either. A
failed placement leaves the last snapshot, and the next run places what it
missed.

Each placement files `new_unassigned_share`, the share of its new story clusters
no saved topic covers, and uploads the joins it weighed and the story cluster
links it made; the next topic map asks the judge about them beside its own.

## Hot topics

Each placement run ranks what is hot in the grown tree and lands
`frontend/public/topics/hot-stories.json`
([contract](../../packages/common-contracts/src/schemas/hot-stories.schema.ts)),
which the home page reads for its
[hot-topic pill](../concepts/design-system.md#the-hot-topic-pill). The `hot`
block of `config/track-topics.json` holds every number below.

| What | Rule |
| --- | --- |
| Hot topic | Its [activity](topic-tree.md#how-events-fade-and-come-back), summed over the events it is the parent of, is `activity_ratio` times the median of its last `baseline_days` days, and `min_outlets` publishers reported it within `outlet_hours`. It stays hot down to `exit_ratio` while a report is within `outlet_hours`; at most `max_topics` |
| Hot event | `event_outlets` publishers report it within `event_hours` |
| Copies | Reports with the same text or headline count once; a publisher is the source name before " - " |
| Shown name | A topic name that [passes the name checks](#how-a-topic-is-named) today and whose held-out headlines the judge did not miss at least as often as they fit; an event's headline |
| Pilled stories | Stories of the last `pill_days` published days in a hot event, or in a hot topic whose cut-off their event reaches, hot events' first and then the most active, at most `max_home_share` of each day's shown stories |
| Gate | Open once `clean_days` measured days broke no tree rule and at least `min_precision_cases` [judged pilled stories](topic-tree-judging.md) were confirmed at `min_placement_precision` or more. Until then the list is written and judged, and no pill shows |
| Freshness | The page shows nothing from a list older than `stale_after_hours` |

Each placement files `home_pilled_share`, the share of the newest day's shown
stories the list pills; a topic run files `pill_precision`. A ranking that fails
keeps the last list and publishes the snapshot anyway, and a re-run never
replaces a list counted later than its own.

## What a run keeps

| What | Where | For |
| --- | --- | --- |
| The tree, its vectors and changes | The [state release](../reference/persist-state-api.md) ([what it holds](topic-tree.md#the-state)) | The next run |
| The map | `topic-state` artifact, 90 days | Reading, and carrying names and digests into the tree |
| The joins placement runs weighed and the links they made | `placement-decisions` artifact, 7 days | The next map's judge cases |
| The hot list | `frontend/public/topics/hot-stories.json` on `main`, replaced by each placement | The home page's pill and the judge's `pill_check` cases |
| Report and run summary | `topic-report` artifact, 90 days | Reading |
| Story vectors | Actions cache | Not encoding a story twice |
| Host fingerprint and task performance | Their ledgers on `main` | The same analysis as every other pipeline |
| One row per metric | The [`topic-metrics` ledger](contracts/state-ledgers.md#what-each-ledger-answers) on `main` | Comparing runs after the artifacts expire |
| The console's view | `state/topic-tree-view/view.json` on `main`, replaced each night | The console's [Topics tab](publishing/what-the-topics-tab-draws.md) |
| Judge cases and setting trials | The `topic-tree-cases` and `tree-setting-trials` ledgers on `main` | [Judging the topic tree](topic-tree-judging.md) |

Each stage runs as a measured task: the first captures the runner's
fingerprint, and each files its duration and outcome. A measurement that fails
never stops the stage. The `record` job files the metric rows with the other
rows, so one commit holds a run's measurements; the view lands in a commit of
its own after them, so a view another run replaced since checkout never holds
the rows back.

## The console's view

After scoring, the `view` step draws the committed tree as the console shows it:
each event's activity and state over `view_days`, the topics that hold them, the
[answers about what happened](#what-happened-in-each-event) and story clusters of
the largest events with the links between them, the merges and splits, and the
last `view_cluster_days` days of story clusters with the judge's marks. It reads
the tree it just published, the map, the judge's answers and the view already on
`main`, whose lineage keeps the events that have since left the tree. It asks no
model, and it runs even when an earlier step failed, so long as the map exists.
Its own failure stops nothing else: the run still keeps the map and the story
vectors. Judge history it cannot read leaves every report unmarked. A topic run
restricted to fewer days writes no view. The caps are the `view_*` keys of
`config/track-topics.json`.

## How a topic is named

Each new topic gets a name of at most 4 words and a one-sentence summary from
`suggest-topic-names`, one topic at a time, largest first:

1. **Hold headlines back.** One story cluster in four, chosen by a hash of its
   founding story (`labels.audit_share`), is never shown to the namer, so the
   name can be tested on headlines it never saw.
2. **List phrases.** `compromise` reads noun phrases from the other clusters'
   headlines. A phrase needs 2 clusters (`word_support`) and must be rarer in the
   nearest topics. A longer phrase goes first when it is at least half as common
   as the commonest single word.
3. **Ask the model** with those phrases, the keywords, some headlines, the
   **topic sentences** of LimTopic ([arXiv 2503.10658](https://arxiv.org/abs/2503.10658)),
   which open the most representative stories, and the names and headlines of the
   2 nearest topics. With one example in the prompt, it picks a phrase or edits
   one, for a name that fits most headlines.
4. **Check the name.** It holds at most 4 words (`name_words`) of plain text.
   Every word but words such as "of" or "and" is used by at least 2 of the topic's
   story clusters; plurals and verb endings match, and an acronym needs a capital,
   so "US" is not "us". No other topic holds the same content words.
5. **Fall back.** A refused name or an unreadable reply leaves the first phrase
   that passes. With none, the keywords stand in.

`label_reason` says why a name is not the model's. `label_check` records whether
the stored name passed, checked again by every describe step against the topic's
current stories and every other name. Only a `passed` name may reach a reader.
A fit keeps a model's name while the topic keeps enough of the events it was
named for, and asks again for a fallback name.
[The judge](topic-tree-judging.md) asks of each passed name whether it covers a
held-out headline, and whether it also covers one of the nearest topic's.

## What happened in each event

Every event with two or more reports carries who, what, whom, where, when, why
and how, which its thread on the console's Topics tab shows. What nothing states
reads `unknown`, as most answers do until the event's stories come from digest
runs that stated their facts.

| Answer | From | How it is read |
| --- | --- | --- |
| Who, whom, where | Each contribution's [story facts](#story-facts-from-the-digest-job): the entity names in the main action | Names compare exactly, so `Sudan` and `South Sudan` stay two. A person's short name counts with a full one, as `Trump` with `Donald Trump`, only when one full name in the event ends with it. The most reported leads; every other stays, each with the publishers that state it |
| What | The main verb's base form, `not` when denied, `(planned)` when still to come | Values written the same count as one. The most reported leads; every other stays with its publishers |
| When | The action's date in UTC days, no finer than stated: a day, `week of`, a month or a year | The same as what |
| Why, how | `explain-event`, asked of the local model for the largest `explanations.max_events` events | Only when two or more reports differ. It reads up to `max_reports` of them in a fenced block and answers in a schema |

The facts are read from the story rows the open store holds, so no article text
is read, and only distinct contributions count: a syndicated copy is one report.
An answer to why or how is dropped when it states a figure no report states,
repeats `copied_words` words of a report in a row or fails the faithfulness
scorer. An event that has left the window's map keeps the why and how the last
view had. [The judge's `fact_check`](topic-tree-judging.md#the-questions) asks
whether the reports support one answer.

## The report

One HTML file with five tabs and no script, opened from the `topic-report`
artifact. Its words come from the run: the briefing, topic names and event
digests from the local model; keywords and topic sentences from the topic
method.

| Tab | Shows |
| --- | --- |
| Overview | The briefing, counts, health, the biggest events with reports per day, stories per day, largest topics |
| Events | Each digest with who, where, when and why, what each report adds, disagreements and a timeline |
| Topics | Every topic's name, keywords, topic sentences, events and newest stories |
| Health | Every map check against its target, the linking measures run by run, every recorded metric beside the last run, digest faithfulness, refusals, clustering variants |
| Run | Time per stage, the machine, the models and settings |

The workflow's run page shows a Markdown summary: health, briefing, biggest
events, a chart of minutes per stage, the checks and event linking against the
last run. Like the console, both read a value measured under an older version of
its metric as not measured.

## Story facts from the digest job

Each digest work shard writes what its stories state, so a topic run reads
names and who did what without running spaCy again. The
[story facts contract](../../packages/common-contracts/src/schemas/story-facts.schema.ts)
declares each line and [`config/story-facts.json`](../../config/story-facts.json)
holds the digest side's settings.

Once every article of the shard has its names and sentences, the worker asks
the text-analysis service for each article's names and parse in a second request
with its own limit (`parse_timeout_seconds`, 10 s). After one parse times out the
shard asks for no more. That request never delays or changes the article's own
names and sentences, which the rest of the job reads from the article as it is.

The article text is Markdown, so facts are read from its prose. Link, image and
heading markup is stripped and link labels stay. Image captions, link cards,
blocks that are only links, and short lines without punctuation, such as
"Advertisement", are left out. A sentence never runs across a paragraph.

| What | How |
| --- | --- |
| Artifact | `story-facts-<run id>-<run attempt>-<shard>`, kept 7 days, from the `Content refresh` and `Digest Work` workflows. A reader lists every artifact whose name starts `story-facts-`. A failed upload costs only the facts |
| File | `story-facts.jsonl`: UTF-8, one JSON object a line, one line a story whose names spaCy read. A story can be in more than one artifact |
| Key | `story_key`, the published `item_id` |

| Field | What it holds |
| --- | --- |
| `entities` | Every spaCy mention in the prose as `text` and `label`, once each. Without a parse, the article's mentions the prose keeps word for word |
| `who`, `did`, `whom` | The main action's actors, its verb's base form and its objects. The headline verb picks it from the spaCy parse |
| `where` | Place names in that sentence |
| `when_from`, `when_to`, `when_precision` | The UTC days of a date in that sentence, resolved against publication time: `day`, `week`, `month` or `year`. A date the action's verbs govern comes first, then the report's, then another in the sentence |
| `negated`, `planned` | Read from the parse: "not", "no" or "failed to"; "will", "plans to" or "expected to" |
| `evidence_sentence` | The sentence the action came from |
| `text_fingerprint` | A MinHash signature of the prose's 5-word shingles and its recipe; only equal recipes compare |
| `fingerprint_complete` | False when extraction cut the article, so a match never removes such a story |

An empty list or a null is unknown. A story has no line when the text-analysis
service could not read its names or the line could not be written, and its
action fields are empty when it has no parse. None of this changes what
publishes.

### How a topic run reads them

Both `Place new stories` and `Track topics` read facts when they link stories,
set by [`config/topic-story-facts.json`](../../config/topic-story-facts.json):

| Step | What happens |
| --- | --- |
| Find | The `story-facts-` artifacts of this repository's `digest.yml` and `digest-work.yml` runs on `main`, from `overlap_hours` (24) before the loaded snapshot, at most `retention_days` (7) back. Those in the snapshot's `consumed_facts` are skipped; of the rest, the newest `max_artifacts` (200) are read |
| Read | `gh run download` and each line against the contract. A line that breaks it is skipped, and a later artifact's line for a story replaces an earlier one |
| Names | A story's names are its headline and summary names, then each entity of a `name_labels` type, at most `name_words` (8) words, that is part of its main action's `who` or `whom`, never a broad country or its publisher. The [join rule, scorer, links and merges](topic-tree.md) read them |
| Keep | The story's row keeps, in its `facts` column, only those entities, the ones among `who`, `whom` and `where`, the verb's base form, the dates, the flags and the fingerprint. Phrases and the evidence sentence are copied article text, and [snapshots are public](topic-tree.md#the-state) |
| Late | A story already in the tree takes its facts, names and row, on the run that first reads them |
| Re-embed | A new encoder recipe writes every story row again; each takes over the facts its old row held, read under the old recipe first |
| Consume | An artifact joins `consumed_facts` once the tree holds one of its stories, so an unpublished story's facts wait; consumed IDs no longer listed are dropped |

A run that cannot read some facts warns, keeps headline and summary names, and
reads them again next time. Places and dates for the join scorer still come from
headlines and summaries.

## The topic method

A fit clusters one vector per event, the mean of its contributions' clustering
vectors, and reads words from each event's central report, all in TypeScript,
with the settings under `topics` in `config/track-topics.json`:

| Step | What it does |
| --- | --- |
| Reduce | `umap-js` takes each vector to 5 dimensions from its exact cosine neighbours, with a fixed seed and the epoch counts of the Python `umap-learn` |
| Cluster | HDBSCAN with excess-of-mass selection. `min_samples` counts neighbours without the point itself, as the Python `hdbscan` package does. The sweep settings cluster the same points for the report. Topics are numbered largest first |
| Weigh words | Each topic's stories joined, cut into words and phrases of 1 to 3 words after English stop words leave, and weighed by class-based TF-IDF (BM25 inverse frequency, square-rooted share); a term needs `min_df` stories. In the tree, each event's share counts by its [activity](topic-tree.md#how-events-fade-and-come-back), while rarity counts every event once |
| Representative stories | 500 seeded draws from each topic, the drawn stories ranked by how close their term weights are to the topic's |
| Keywords | The 40 heaviest terms are embedded with the clustering prefix; the 10 closest to the mean vector of the 5 most representative stories are kept, then maximal marginal relevance |
| Scores | Silhouette and DBCV on the 5D points, C_v coherence of the keywords |

The code is `fit-story-topics.ts` and the modules it names. An update places a
new event by cosine to the saved topic centres, and runs this only on the events
left unplaced.

## Settings

`config/track-topics.json` holds every tunable value of the map,
`config/topic-story-facts.json` [how facts are read](#how-a-topic-run-reads-them),
`config/topic-metrics.json` the metric registry, `config/topic-quality.json`
the labelled pairs, the report's `trend_days` and the judged cases and trials,
and `config/topic-join-scorer.json` the [join scorer](topic-tree-judging.md#the-join-scorer);
a fresh clone runs on them.
The [API reference](../reference/track-topics-api.md) lists the methods.

## The quality measures

The map's own checks, shown in the report and saved in the map.

| Measure | Target | What a miss suggests |
| --- | --- | --- |
| Unassigned share | 15% to 30% | Clusters too loose, or too strict |
| Silhouette, on the 5D projection | 0.35 or more | Topics blur into each other |
| DBCV (density-based cluster validity) | 0.25 or more | Poor density separation |
| Coherence (C_v) | 0.55 or more | Keywords that do not occur together |
| Keyword variety | 75% or more | Topics recycle the same words |
| Largest topic share | 15% or less | One catch-all topic |
| Name faithfulness (median cosine of name and summary to the topic centre) | 0.65 or more | Names drifting from their stories |
| Replies parsed | 98% or more | The prompt or the model is unstable |
| Digests passed | 90% or more | Summaries failing the fact checks |
| New groups unassigned, on an update | 40% or less | Events the saved topics do not cover; the next run fits |

The map also counts pairs of events inside a topic that are near copies
(cosine 0.90 or more) or related (0.65 to 0.90). Targets come from the
[metric registry](../../config/topic-metrics.json), and for silhouette,
coherence, keyword variety and name faithfulness, which it does not hold, from
`config/track-topics.json`; they are never used to choose output. Coherence
windows read each story's terms in reading order. On an update, silhouette, DBCV
and coherence are those of the last fit.

## The topic metrics

Each run files what it measured to the
[`topic-metrics` ledger](contracts/state-ledgers.md#what-each-ledger-answers),
one row per metric. [`config/topic-metrics.json`](../../config/topic-metrics.json)
names each metric once: its meaning, unit, better direction, target, role (climb,
veto or watch), the decision it informs and a version; what was considered and
left out is under `not_collected`. A value under an unlisted id is refused, so a
new metric is a registry entry and its measuring code, never a new column. A row
keeps numerator and denominator, so runs combine, a digest of the grouping
settings behind the map and, for judged values, the judge.

All of these are computed by code:

| Measures | How they are read |
| --- | --- |
| Events split across topics, or partly unplaced | Of events with two or more story clusters; both break the rule that an event has one topic |
| Reports and days per event, one-report events, events across days, past the join window, longest, repeating a headline | From the map, whose story groups are its story clusters |
| Weakest link | Each event's story clusters ordered by first report; the lowest similarity between consecutive central reports, averaged over events with two or more. It uses the clustering prefix, not the event prefix the linker joins on, so a looser join floor does not move it by construction |
| IDs kept | Of the last run's story clusters, events and topics with enough stories still in the window (two; a topic needs its match floor), the share whose ID now holds more than half of them, so an even split keeps none. Topics count on fit runs only, since an update copies them; a map saved before IDs lasted is not measured |
| Events merged and split off | The [merges and splits](topic-tree.md#merging-and-splitting) the run applied, and the splits that undid a recent merge |
| Story cluster size (95th percentile, largest) and one-report clusters | The newest `story-clusters` observation on the window's latest day that has one |
| Repeated reports, topics, unplaced stories, largest topic, DBCV, new clusters unplaced, replies parsed, digests passed, near-copy and related pairs | The map's own counts |
| Wrong and missed joins (all pairs and pairs on different days), B-Cubed, CEAF-e, near copies | A replay on labelled pairs |

The judged metrics, the frozen windows they replay and the trials that move the
event join floors and adopt a fitted join scorer are in
[judging the topic tree](topic-tree-judging.md).

**The replay** runs the linker on the pairs of
`corpus/encoder-comparison-1/judgments/`, each connected set of pairs on its own,
so a pair nobody labelled is never counted as an error. Each pair carries two
model-written labels, and no person has confirmed either, so read the values as a
trend, not a truth. The [event labels](../../corpus/encoder-comparison-1/README.md#event-labels)
(one happening, its later developments included) score the joins, B-Cubed and
CEAF-e; the occurrence labels (one specific occurrence) score only near copies.
The pairs are all same-day or next-day, so the replay measures the joins that
form a long chain, not the chain itself; the map measures show the chain.

A measure with nothing to average over writes no row, and reads as not measured.

## Design rationale

**The tree is the state.** The snapshot holds every ID, centre, cut-off and name,
so the saved map only hands over the names and digests the model wrote after the
snapshot was published. A map of an older format is read once, for those names
and digests by shared stories; its IDs are not used.

**The topic method is TypeScript.** The topic job installs no Python. Only UMAP
(`umap-js`) and the seeded generators (`pure-rand`) are bought: no TypeScript
library covers the rest, `hdbscan-ts` squares distances and so picks other
clusters, `hdbscanjs` builds the merge tree but selects no cluster from it, and
`clusternova` keeps every pair of points in memory.

**HDBSCAN is the `hdbscan` package's, with a fixed tie order.** On one window of
9,475 stories (7,076 story clusters) and the same 5D points, the two give the
same clusters and probabilities, and the whole method the same topics, words,
representative stories and scores, when both break ties alike. Against the
package's default call the adjusted Rand index is 0.98 at 15/5 and 0.94 to 0.99
across the sweep: that call approximates the spanning tree and sorts tied edges
in an order that depends on the CPU, and its own exact mode agrees with it only
at 0.95 to 0.98.

**The layout starts at random.** umap-learn starts from a spectral layout that
`umap-js` lacks, so the projections cannot match and are judged by the measures,
on that window with three seeds each. Topic count (103 to 114 against 105 to
116), unplaced share, DBCV, coherence and keyword variety are close to Python's.
Silhouette is 0.56 to 0.58 against 0.59 to 0.61, and the largest topic holds 4.5
to 4.7% of stories against 2.3 to 3.7%, because the renewable-energy stories form
one topic rather than two or three. umap-learn with a random start merged them
too in some seeds, so the start does it. Every target holds. A fit takes about
27 s after embedding on a 4 vCPU runner, as the Python fit did.

**Daily updates, weekly fits.** A daily fit would rename topics every day.
Updates keep names steady and cost a fraction of a fit; the drift rule catches
news the old topics miss.

**Placement after every digest run, as its own workflow.** Once a day would leave
a story without an event or topic until the next night, and a job inside the
digest workflow would make publishing wait on topic code.

**Placement joins travel to the judge.** Placement runs make most joins, so a map
run alone would ask the judge only about stories published after the last one.
They travel as artifacts rather than in the snapshot, whose contract they would
change for data only the next judge draw reads; a lost file only thins that draw.

**The hot list is its own file.** Topic fields on the published day would rewrite
days after they shipped. One small list, replaced by each placement, leaves every
day as published, carries its own gate so no one switches the pill on by hand,
and goes quiet on its own when placements stop.

**EmbeddingGemma-2 instead of MiniLM.** It separates themes and events better,
reads 8,192 tokens against 256, and Assembly already embeds stories with it.
The cost is time: roughly ten times slower per story on a runner.

**One vote per event.** Fitting on every report would let one syndicated story
become a topic of its own.

**Choices in the topic method.** Each is deliberate:

- `min_df` is counted over stories. Counted over one joined text per topic,
  `min_df=2` would delete every term only one topic uses.
- Maximal marginal relevance receives exactly the `top_n` words it may keep, so
  `mmr_diversity` changes nothing at these settings.
- The token pattern reads any script and keeps hyphens and accents.
- An event joins a saved topic by cosine to its centre. The cut-off is the
  topic's own 5th percentile, never under 0.5.
- No fixed duplicate band: the story-cluster service already groups repeats, and
  event links need shared names below 0.9 similarity. Words that belong to one
  written name, such as a given name and surname, a place and its short form, or
  a name and its initials, count as one shared name. A compass or qualifier word
  makes another place: "North Korea", "South Korea" and "Korea" are three names,
  as are "Sudan" and "South Sudan". New Delhi is Delhi.
- A keyword whose words all appear in a higher-ranked keyword is dropped.

**No two-dimensional projection.** The report lists topics, events and stories;
a scatter plot adds little to reading them.

**One long metrics ledger.** The map and report artifacts expire after 90 days,
so a change in linking could not be compared with last quarter's. One row per
metric per run is small, the report reads it back for its trend, and a new metric
needs no schema change, where a column on the old `topic-quality` row would have
changed its contract each time. That ledger is no longer written; its rows stay
readable. The measures stay out of the saved map, so adding one never forces a
refit. For the same reason their settings are in their own files: a new
`config/track-topics.json` version makes the next run cluster again. A measure's
target is declared once, in the registry; `config/track-topics.json` keeps
targets only for measures the registry does not hold.

**Joins are scored on event labels.** An occurrence label calls a ferry sinking
and its later death toll two things, but they are one event, so joins scored on
those labels counted correct joins as wrong: 214 of the 547 pairs they call
different are one event.

**The replay links each set of pairs on its own.** B-Cubed and CEAF-e need a
complete grouping, and no full event labelling of a window exists. Linking all
labelled reports together would score every join between two unlabelled pairs as
wrong. Each connected set of pairs is linked alone instead, at the cost of not
seeing chains, which the map measures report.

**Who, what, where and when from the parser; why and how from the model.** Asking
a model for all of them for every story would cost about 170 minutes of runner
time a day (estimate). The digest job already states who did what, where and when,
so only why and how need a call, and only where two reports can say more than one
summary does. The record is read again from the story rows each run rather than
kept, so it cannot drift from the facts.

**The join floors move by trial.** 0.9, and 0.85 with shared names: a replay over
labelled report pairs found this the floor with the fewest wrong joins while
missed joins stay within five points of those at 0.88.
[Judged trials](topic-tree-judging.md) move them from there. Editions of one
recurring series, such as city gold prices, read above any floor, so a
[headline rule](topic-tree.md#editions-of-a-recurring-series) keeps them apart.

**Clusters hold at least 15 events.** On 20 labelled story pairs from one window,
`min_cluster_size` 30 with `min_samples` 4 put 6 of 9 unrelated pairs in one
topic (renewables with US politics); 15 with 5 put none, splitting only solar
from grid and hydrogen. The report's clustering variants table still shows 30/4,
and a topic trial may adopt it only on judged evidence.

**A name says only what its stories say.** Every proper noun must appear in
member text, and code cannot tell a proper noun reliably: `compromise` reads most
title-cased words as proper nouns and many names, such as "musk", as plain ones.
So every word of a name must appear, not only the names. A name that needs a word
no story uses falls back to a headline phrase, which is made of the same words.

**Two story clusters, not one.** Names are model output from strangers' pages, so
one page's words alone can never name a topic.

**The namer never reads a quarter of the clusters.** Testing a name on headlines
the namer read would measure how well it read its prompt. The split is by story
cluster, so a copy cannot carry a held-out headline to the namer, and keywords
the other stories do not use are left out. The hash never changes, so a name
carried across runs was made without them too.

**Headlines are read with a leading "The".** `compromise` reads a headline's
first word as a command ("Dam failure floods villages"), and headlines drop
their articles.

**Membership is computed, never written.** Which stories make an event or a topic
comes from vectors, names and dates, so a run can be repeated and checked. The
naming model writes words only. The judge's answers change the tree only through
gates: a merge it confirms, a topic split its odd-one-out answers allow, and the
join settings and scorer they prove.

**A false event link is the main risk.** A digest of two different events can
read well and still pass a faithfulness check, because each sentence has some
supporting report. The controls are the founder floor, the recent-member rule or
a scorer proven on held-out judged joins, the per-report additions and the
source headlines shown beside every digest.

**A digest is checked sentence by sentence against all its reports.** A merged
sentence draws on several reports, so no single one need support it. The
weakest sentence decides; a refused draft stays in the map and the report, and
the central report's own headline and summary stand in for it.
`compromise`, already used by feed planning, splits the sentences. The briefing
passes the same number and faithfulness checks against the digests it reads, or
the report shows none.

**Story facts leave a digest run as an artifact, not a ledger.** A line a story
would grow `main` with article words that the topic state keeps anyway. Every
word kept is cut from the article, except a verb's base form, kept only when it
is one plain word. The fingerprint covers the whole text the job holds, so two
copies match even when the model was given a shorter one. Its hash functions
come from a configured seed, because the MinHash library's factory draws them at
random and no two runs could then be compared. Dates come from `chrono-node`;
a quarter, a span of time, a bare clock time or a date counted from another
event stays unknown. Headline verb forms come from `compromise`, already used
here.

**The parse is its own request.** Actions are read from the tokens rather than
the service's `relations`, whose cost grows with the square of an article's
length: at about 7,000 words it runs past the 15 s request limit, and asked in
one request it took the article's names and sentences with it.

**Facts are read from prose.** In the first production run, 47 of 100 stories
carried `[link]` in who, whom or the evidence sentence, and whole actions came
from link lists and photo captions. The chart evidence keeps reading the article
as it is. A date from the same sentence counts, but never one a clause describing
a noun states ("founded in 1998"), one after "since" or "until", or, for a plan,
the day it was announced.

**A facts name joins only when it takes part in the main action.** Measured on
100 stories of one production run: with every named entity as a name, story pairs
sharing two names rose from 40 to 216, mostly unrelated; with entities in `who`
or `whom` only, to 43, three of the five new pairs one event. Facts names alone
share 7 pairs, so headline and summary names stay.

**A run lists digest runs, not all artifacts.** A digest run uploads about 140
artifacts, so listing the repository's would cost more every week; listing the
digest runs since the loaded snapshot reads a window. The facts settings have
their own file, because a new `config/track-topics.json` version makes the next
run cluster again.

**Fetched text.** Titles and summaries reach the model only inside the untrusted
fence, replies are bound by a JSON schema, and the report escapes all story
text. A headline or summary with a figure no report states is refused, and any
other field with one is dropped. A report's date digits count only inside a
written date.

**Reply length caps sit far above the asked lengths.** The grammar ends a string
at its cap mid-word, so the prompt asks for short text and any field that still
reaches its cap is cut back to a whole sentence.

## See also

- [Topics, explained](../concepts/topics/index.html) - the interactive pages.
- [Judging the topic tree](topic-tree-judging.md)
- [The topic tree](topic-tree.md)
- [How the local cluster API proposes event membership](cluster-stories.md)
- [What still runs in Python](what-still-runs-in-python.md)
