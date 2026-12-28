# What the Topics tab draws

**Last Updated**: 2026-12-28

The Judgement route's Topics tab, `/console/judgement/topics/`, answers one
question: is the topic tree grouping the news well, and what became of each
event? The tree itself is described on [its own page](../topic-tree.md), and
the run that measures it on [Track topics](../track-topics.md).

## What it reads

| Source | Read by | What it holds |
| --- | --- | --- |
| `topic-metrics` ledger | the browser, through the [panel door](how-the-query-door-answers-a-panel.md) | one row per metric, run and population |
| `tree-setting-trials` ledger | the browser, over the widest window preset | each grouping setting tried and its newest state |
| `state/topic-tree-view/view.json` | the browser, one fetch | lineage, event threads and the newest days' judged story clusters |
| [`config/topic-metrics.json`](../../../config/topic-metrics.json) | the server load | each metric's level, role, target and meaning |

The window control moves the health, quality and trial panels; a level's table
of every metric covers its own `topic_table_days` days. The lineage, the threads
and the story clusters cover the days the view holds, and say so on the page. A
build with no committed view fetches nothing.

## Panels

| Panel | What it shows |
| --- | --- |
| `topic-health` | every metric that misses its target, the broken tree rules as the one large number, merges and splits, and when the tree was last drafted. The rules count an event's main topic only, never its [second one](../topic-tree.md#a-second-topic) |
| `topic-quality` | one card per level: its climb number, that number's trend with a mark at each kept trial, its veto rows off-target first, and every metric of the level on demand, each with its last `topic_table_days` (30) days |
| `topic-trials` | the newest trials, one row each: the gain as a dot with its interval against no change. The night's re-filing of a setting in force is neither a new state nor a new adoption |
| `topic-lineage` | events with two or more reports under their main topics, each day's activity as thickness, "also in" after an event's name where it has a second topic, and an event's thread on demand |
| `topic-clusters` | one day's story clusters, one square per report, marked by the judge |

**Levels, roles and targets come from the registry.** A metric added to
`config/topic-metrics.json` appears in its level's table without a code change.
A watch metric never turns red: a miss shows as a hollow mark. A value no run
measured shows a dash, never zero. A day with several runs adds their
numerators and denominators, a count of what each run did adds up over the
runs, and an interval is drawn only where one run measured the day. A replay on
a frozen tune or holdout set is not the live tree and is not drawn here.

**The judge is a model.** A judged number says what a second model thought of
the reports, not what a person would. A day whose judge missed a planted known
answer is marked X on the trends.

## Lineage and threads

A band's thickness is that day's activity, so an event tapers as its reports
age. An event that began inside the view starts with an open ring while it is
emerging; active is solid, fading a tint, dormant a hairline, and the state is
written at the band's end. A merge or split curves into its heir and has a
sentence below the chart; a merged topic keeps its own line, listed under its
heir, up to the day it joined. A merged event that held so little that no view
ever listed or could name it is left out. A merged event's past days are not
added again to a topic whose line already holds them through the event that
absorbed it. Choosing an event opens its
[who, what, whom, where, when, why and how](../track-topics.md#what-happened-in-each-event),
`unknown` where nothing states one, its half-life, and its story clusters on a
time line: `follows` arcs above,
`related` arcs below and dashed. Each cluster draws its strongest link and shows
the rest when picked. Arc width compares only weights of the newest relation
version. Below 640 px the thread is a dated list.

An event is listed once, under its main topic. Its second topic is named after
its name, in the reading strip and at the top of its thread; a long event name
keeps at least three fifths of its row. The second topic need not be one the
lineage lists. Every night it takes that topic's current name, also on an event
the hot tree no longer holds, and it goes once the topic merges away or has only
a keyword title.

## One day's clusters

One row per story cluster of two or more reports, largest first, one square per
report in time order. A solid square is a report the judge agrees belongs, a
slashed one does not belong, a dashed one is missing from the cluster, and a grey
one is not judged. Where the judge agreed no pair but told reports apart, the
cluster's central report stands for it only if a verdict weighed that report.
Groups of single reports the judge says tell one occurrence
are listed, with the count of reports that stood alone.

## Design rationale

**One committed view, rewritten each night.** The lineage needs the whole tree
and the judge's answers, which the ledgers do not hold in a browser-sized form.
The nightly topic job writes one capped file, so the page reads a fixed-size
input however long the history grows, and git keeps the earlier views.

| Alternative | Why not |
| --- | --- |
| A `/console/topics/` page of its own | Page names are still mirrored in a Python contract, so a new page costs the same edit in two languages |
| A force-directed story map | Position would carry no meaning, nodes would jump between builds and a phone cannot read it |
| A Sankey of how topics evolve | Thirty day columns cannot be labelled |
| Fetch the view from the release at build time | Console panels read committed files; changing that saves about 25 MB of history a year (estimate) |

## See also

- [console.md](console.md) - the console's routes and which panel answers what.
- [which-console-surfaces-follow-the-window-and-which-say-why-not.md](which-console-surfaces-follow-the-window-and-which-say-why-not.md) - the window rules.
- [../track-topics.md](../track-topics.md) - the nightly job that writes the view.
