# Judging the topic tree

**Last Updated**: 2026-12-30

How do judged cases score the topic tree, fit its join scorer, move its join
floors and try its topic clustering? The topic run asks questions about
[its own tree](topic-tree.md), the nightly content-similarity judge answers them,
and the answers score any setting by replaying it. No step waits for a person.

## The loop

1. A topic run draws cases from the tree it built and files them in
   `topic-tree-cases` with the chance each had of being drawn.
2. That night the [LLM council](publishing/llm-council.md) asks the judge each
   case twice and files `topic-tree-verdicts`.
3. Two days later a topic run scores the trusted answers per level and files
   `topic-metrics` rows with bootstrap intervals.
4. The same run replays two frozen windows under candidate join floors and topic
   clusterings and files `tree-setting-trials`. The newest adopted setting of
   each level is the one every later run uses.

## The questions

| Task | Asks | Cases drawn from |
| --- | --- | --- |
| `same_occurrence` | Do two reports tell the same occurrence? | Pairs inside a story cluster, every pair weighing the same, with identical headlines sampled on their own; a cluster and its closest other cluster |
| `event_join` | Does a new report belong to the event its first report started, shown that report, named as first, and up to three newest reports? | The joins, near misses and rejections of the run's new story clusters, and reports sharing only a rare name, each split by days since the event's newest report (0-1, 2-4, 5-14, 15 or more); and, beside the earliest report alone, other story clusters of the live events |
| `block_grouping` | How do up to six related reports group into events and occurrences? | A cluster with a copy and its neighbours; reports whose pair answers contradict each other |
| `odd_story`, `odd_event` | Which of six reports or headlines does not belong? Chance is 1 in 6 | Five from an event or topic and one from the nearest; a topic gets up to three different draws |
| `duplicate_topic` | Are two groups of headlines one subject? | Each topic beside its nearest one |
| `name_coverage` | Is a headline about the subject a topic's name says? | For each passed name, one headline of the topic the namer never read, and one of the nearest topic's as a foil |
| `relation` | Are two linked story clusters linked developments of one happening? | The new [follows and related links](topic-tree.md#links-between-story-clusters) of the run and of the placements before it, the central report of each end |
| `pill_check` | Is a story that wears the hot pill about the topic or event it names? | Each pilled story of the committed [hot list](track-topics.md#hot-topics), beside up to three other reports of that topic or event, other story clusters first |
| `fact_check` | Do an event's reports support one of its [answers](track-topics.md#what-happened-in-each-event)? | For each event, one of its who, what, whom, where and when answers and one of its why and how, shown the reports that state it first, then the event's others, up to six |

Each join case keeps what the linker weighed: both floors, the recent members
passed, shared names, the publication gap, the candidate's rank and margin, the
[scorer's measures](topic-tree.md#how-a-new-story-cluster-finds-its-event), the
fixed rule's verdict and, when a scorer joins, its probability. A trial's join
questions keep what its replay weighed, with the verdict of the rule in force,
not the candidate's. A rare-name question is not weighed, so a later draw that
has the measures may ask it again.

A run also checks what the live tree holds: up to 20 story clusters of its
events, each beside the event's earliest report in the window. They score only
`event_member_wrong_join_share`, the share of live reports sitting in another
happening's event, whatever the linker weighed when it joined them.

A run's [event merges and splits](topic-tree.md#merging-and-splitting) are asked
as `event_join` too: does the moved part's founding report belong to the event,
shown its founder and newest reports? A merge is right on YES and a split on NO.
These cases score only that change's precision, and a run draws up to 5 of each
kind. A proposed merge that enough runs agree on is asked the same way, the later
event's founding report against the earlier event's alone: only a YES lets it
merge, and the answers score the merge rule. A run draws up to 15.

A question never shows a score, the current grouping or a role. Both readings
swap the sides or reshuffle the items. A case's id comes from its task and its
stories, so one question keeps one id; a merge, split, proposal or member
question keeps its own, so a join asked of the same reports never takes its
place. The judge reads each story's text from the published days by story key,
inside the untrusted fence. A `name_coverage` question also shows the topic's
name, fenced too because a model wrote it from strangers' headlines; its
readings swap the name and the headline, and its id includes the name, so a
renamed topic is asked again. Its case row holds the name in `topic_name`, as a
`pill_check` row does; every other row holds null. A
`pill_check` question shows the hot name and the other reports' headlines, then
the pilled story, and its readings swap the two. Its id keys on the story and
the name only, so a story is asked once under one name. A `fact_check` shows the
answer, such as `Who: Anita Desai`, fenced beside its reports; the case row holds
it in `claim`, null on every other row, and its readings swap the answer and the
reports.

**Planted cases** with known answers live in
`config/judges/content-similarity-canaries.json` (`tree_cases`). A council run
counts only when it answered at least one planted case and every planted case
it was asked came out as expected both ways. One miss voids the whole run's tree
verdicts; the cases are asked again. So a planted case must be one a working
judge gets right. A fire against the arrest over it is not planted: every model
compared answered "same occurrence" both ways.

A verdict keeps the digest of its task's prompt, answer shape and request
settings. Once a task is answered under a newer digest, its older answers stop
counting: a changed question is a new question.

**A second model family audits.** Each day the topic run asks its own model a
sample of up to 10 of the judge's trusted yes-or-no answers (`audit_cases`),
both ways, and records `judge_audit_agreement`. A judge and auditor of one
family are not compared. That is the case while the
[judge](publishing/how-the-content-similarity-judge-follows-its-thresholds.md#how-the-judge-reads-a-pair)
runs Qwen3.8 9B: the topic run's own model, Ornith 1.5 9B, has the same `qwen35`
architecture, so each run logs `tree_audit_skipped` with `same_family`, records
no agreement, and also skips the audit of the live joins of a
[join scorer](#the-join-scorer), which its rollback depends on.

## The scores

Each case counts by the inverse of its sampling chance. Unreadable, disagreeing
and `UNCLEAR` answers are unresolved and count toward no score except the odd
one out, which counts each reading, and the why and how of a `fact_check`: a
model wrote those from the reports, so one they do not state counts as
unsupported. A who, what, whom, where or when comes from the full article, which
the judge does not read, so reports that neither state nor deny it decide
nothing.

| Level | Climbs on | Must not get worse |
| --- | --- | --- |
| Story cluster | B-Cubed F0.5 on judged blocks | Recall, mate precision, largest cluster |
| Event | Wrong joins on judged joins, lower is better | Missed joins past the [ceiling](#frozen-windows-and-trials), CEAF-e, events per judged event, weakest link |
| Topic | Odd-one-out accuracy | Unplaced share, duplicate topics, IDs kept |

The [registry](../../config/topic-metrics.json) names every metric, including
precision, recall, wrong and missed joins by day gap, link precision, merge and
split precision, the share of held-out headlines and of foils that a name covers,
the share of pilled stories that belong to their hot topic or event
(`pill_precision`, which opens the [pill's gate](track-topics.md#hot-topics)),
the share of event answers its reports support and of why and how they state,
and the judge's own health (planted caught, same answer both ways, unresolved
share, minutes). Intervals are 95 percent over 1,000 resamples of the cases,
drawn from a seeded stream, so a re-run gives the same numbers. `population` says
whether a row scored the live tree or a frozen window.

## Frozen windows and trials

`tune` (2026-12-29 to 2027-01-01) and `holdout` (2027-01-02 to 05) hold fixed
published days, chosen after stories began to carry
[facts](track-topics.md#how-a-topic-run-reads-them). Each is replayed only once
its last day has ended, so its tree does not change under a trial. A replay
groups their reports by the published links, takes names from the text and the
kept facts as a live run does, and links them from an empty tree; only answers
about its own stories count. Their vectors and facts stay in the
[state snapshot](topic-tree.md#the-state), so each story is encoded once. A level
runs one trial at a time, and the two share up to 20 new questions a night.

**Event join floors.** A candidate moves `link_similarity`, `anchored_similarity`
or the founder floor by 0.02; while a [join scorer](#the-join-scorer) joins, only
the founder floor still decides a join, so only it moves. The run asks only where
the candidate tree differs, and decides once 30 tune cases, 10 of them judged
joins to another event (`min_different_event_cases`), and every changed join are
answered, or after 14 days. It is adopted only when:

- at least those 10 `tune` cases are joins to another event;
- the interval of its paired fall in wrong joins on `tune` is wholly above zero;
- it stays under the missed-join ceiling: of the `tune` cases judged one event,
  it misses at most `max_rise` (0.05) more than the reference floors miss on the
  same cases, both under `judged.missed_join_ceiling`;
- neither CEAF-e nor events per judged event is surely worse, and the weakest
  link's interval is not wholly below the current one;
- on `holdout`, which no trial chooses against, it wrongly joins no more.

**Topic clustering.** `judged.topic_trials`, committed false, switches these off
and closes a waiting one. A candidate is one `topics.sweep` setting. Both sides
cluster the same replayed events from the same projection, and each asks its own
up to 30 odd-one-out and 10 duplicate-topic questions a window. It is decided once
every question is answered, or after 14 days, and adopted only when:

- the interval of its unpaired odd-one-out gain on `tune` is wholly above zero;
- topics are not surely duplicated more, the unplaced share lies no further
  outside 15 to 30%, and half the current topics or more would keep their ID;
- its gain on `holdout` is not negative.

Otherwise it is held. An adopted setting is filed again every day, so it stays
inside the days the run reads. Setting `judged` to null turns the judged cases,
scores and trials off; the rows already filed stay.

## The join scorer

A logistic model over the
[ten measures](topic-tree.md#how-a-new-story-cluster-finds-its-event) of a story
cluster and a hot candidate event, joining above the founder floor; a
[dormant event comes back](topic-tree.md#how-events-fade-and-come-back) by the
fixed rule. While in force, it also groups story clusters for
[merges and splits](topic-tree.md#merging-and-splitting).
`config/topic-join-scorer.json` holds its settings.

| Step | Rule |
| --- | --- |
| Fit | On a run that fitted topics, at most once in `cadence.fit_every_days`, `ml-logistic-regression` learns from the agreed YES or NO `event_join` answers the linker measured, leaving out the `holdout` window and every story published in its days; it needs `min_cases` (200) |
| Cut | The probability with the best F1 whose precision on those answers reaches `precision_floor` (0.90), at most `max_cut_step` (0.05) from the cut in force |
| Gates | On at least `min_holdout_joins` (400) judged `holdout` joins, `judged.min_different_event_cases` (10) of them to another event, the lower 95% bound of its precision reaches `precision_floor`, it surely makes fewer wrong joins than the fixed rule in force and it stays under the [missed-join ceiling](#frozen-windows-and-trials) |
| Trial | A version that clears the gates is tried like a floor step, ahead of any step, and must clear them again when decided; one that fails them is filed `held` with why |
| Rollback | A second model family judges up to `judged.audit_cases` (10) of the live joins the version in force made, a night, and the counts add up over every night it was in force; once `min_audit_joins` (30) are settled, a version whose upper bound of the confirmed share is below `precision_floor` is filed `rolled_back` and the one before it, or the fixed rule, joins again |

The fit, the cut and the gates weigh each case by the inverse of its sampling
chance, measure joins under the founder floor as the linker decides them, and
bound a share by the cases' effective number. Every version is filed in
`tree-setting-trials` with the whole model, so any run can apply or restore it.

## Settings

| File | Holds |
| --- | --- |
| `config/topic-quality.json` `judged` | Windows, frozen draws a night, lookback, verdict lag, miss split, margins, trial step, missed-join ceiling, different-event minimum, expiry, sizes and topic vetoes, bootstrap |
| `config/topic-metrics.json` `nightly_sample` | How many live cases each kind draws a night |
| `config/topic-join-scorer.json` | The scorer's measures, fit and gates |
| `config/track-topics.json` `tree.scorer_enforced` | Whether a scorer that cleared its gates joins; false keeps the fixed rule |
| `config/judges/content-similarity-judge.json` `tree_cases` | Cases a night, lookback, reasoning budgets, repeat penalty, one prompt file a task |

A night draws about 165 live and 35 frozen cases, plus up to 10 about the run's
merges and splits, up to 15 proposed merges and up to 20 for the trials. Tree
cases run after the pair draw and stop at the shard's deadline; what is left, or
past `nightly_limit`, is asked on a later night.

## Design rationale

**The judge is blind.** Showing the current grouping would let the judge agree
with the system it grades.

**Verdicts are scored two days late.** The council judging a day's cases starts
at 22:00 UTC the next day and runs for hours, so a run scores the council night
two days back, which has finished.

**Names are tested on headlines the namer never read.** A name judged on the
headlines it was written from would score itself. The foil from the nearest
topic catches a name so broad that it covers anything.

**Topic trials are off.** With about 30 questions a side only a gain near 25
points would pass (an estimate), so their judge time checks live joins instead,
and live block groupings dropped from 10 to 3.

**Live joins come from the linker's own decisions.** The tree grows night by
night, so replaying one window from nothing would not give the joins it made.

**One trial a level.** Every new question costs a model call, and two candidates
of one level would split the same nightly budget.

**Event joins climb on wrong joins.** A wrong join puts two happenings under one
event; a missed one only shows a happening twice. B-Cubed F1 can rise while wrong
joins rise.

**A fall in wrong joins needs cases to fall on.** A resample without a join to
another event has no share and is left out, so with one such case every resample
left agrees and the interval looks certain. Below the minimum the trial files no
gain.

**The missed-join ceiling starts from fixed reference floors.** It stops a
setting from winning by joining almost nothing. A ceiling measured from the
setting in force would rise with every adoption, and an absolute share would not
carry over: the judged cases are joins and near misses weighted by their chance
of being drawn, not a set like the labelled pairs. So each run replays the
windows under committed reference floors and measures the candidate against them
on the same cases; only a commit moves them.

**The committed judge stays the similarity judge.** A second tenant would
duplicate its shard, settle and report code. While research on the judge
continues it runs Qwen3.8 9B, which on these questions matched 2 fewer of 60
labels than Gemma 4 12B, a gap inside the noise
([readings](../reference/benchmarks/what-candidate-judges-answer-on-tree-questions.md)).

**A second family rolls a scorer back.** The scorer learned from the judge's
answers, so only a model that did not teach it can catch a mistake both repeat.
A night settles ten joins at most, so testing each alone would soon roll back a
version at 90% true precision; the counts add up instead.

## See also

- [The topic tree](topic-tree.md)
- [Topics, events and consolidated digests](track-topics.md)
- [The LLM-COUNCIL](publishing/llm-council.md)
- [State ledgers](contracts/state-ledgers.md)
