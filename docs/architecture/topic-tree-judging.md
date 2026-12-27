# Judging the topic tree

**Last Updated**: 2026-12-27

How do judged cases score the topic tree, move its event join floors and try its
topic clustering? The topic run asks questions about [its own tree](topic-tree.md),
the nightly content-similarity judge answers them, and the answers score any
setting by replaying it. No step waits for a person.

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
| `event_join` | Does a new report belong to an event, shown its founder and up to three newest reports? | The joins, near misses and rejections of the run's new story clusters, and reports sharing only a rare name, each split by days since the event's newest report (0-1, 2-4, 5-14, 15 or more) |
| `block_grouping` | How do up to six related reports group into events and occurrences? | A cluster with a copy and its neighbours; reports whose pair answers contradict each other |
| `odd_story`, `odd_event` | Which of six reports or headlines does not belong? Chance is 1 in 6 | Five from an event or topic and one from the nearest; a topic gets up to three different draws |
| `duplicate_topic` | Are two groups of headlines one subject? | Each topic beside its nearest one |
| `name_coverage` | Is a headline about the subject a topic's name says? | For each passed name, one headline of the topic the namer never read, and one of the nearest topic's as a foil |

Each join case keeps what the linker weighed: both floors, the recent members
passed, shared names, the publication gap and the candidate's rank and margin.

A question never shows a score, the current grouping or a role. Both readings
swap the sides or reshuffle the items. A case's id comes from its task and its
stories, so one question keeps one id. The judge reads each story's text from
the published days by story key, inside the untrusted fence. A `name_coverage`
question also shows the topic's name, fenced too because a model wrote it from
strangers' headlines; its readings swap the name and the headline, and its id
includes the name, so a renamed topic is asked again. Its case row spells the
name in `features`, one code point each (`topic_name_0`, `topic_name_1`, and so
on), so the published ledger keeps its columns.

**Planted cases** with known answers live in
`config/judges/content-similarity-canaries.json` (`tree_cases`). A council run
counts only when it answered at least one planted case and every planted case
it was asked came out as expected both ways. One miss voids the whole run's tree
verdicts; the cases are asked again. So a planted case must be one a working
judge gets right. A fire against the arrest over it is not planted: every model
compared answered "same occurrence" both ways.

**A second model family audits.** Each day the topic run asks its own model a
sample of up to 10 of the judge's trusted yes-or-no answers (`audit_cases`),
both ways, and records `judge_audit_agreement`. A judge and auditor of one
family are not compared.

## The scores

Each case counts by the inverse of its sampling chance. Unreadable, disagreeing
and `UNCLEAR` answers are unresolved and count toward no score except the odd
one out, which counts each reading.

| Level | Climbs on | Must not get worse |
| --- | --- | --- |
| Story cluster | B-Cubed F0.5 on judged blocks | Recall, mate precision, largest cluster |
| Event | B-Cubed F1 on judged joins and blocks | CEAF-e, events per judged event, weakest link |
| Topic | Odd-one-out accuracy | Unplaced share, duplicate topics, IDs kept |

The [registry](../../config/topic-metrics.json) names every metric, including
precision, recall, wrong and missed joins by day gap, the share of held-out
headlines and of foils that a name covers, and the judge's own health
(planted caught, same answer both ways, unresolved share, minutes). Intervals
are 95 percent over 1,000 resamples of the cases, drawn from a seeded stream, so
a re-run gives the same numbers. `population` says whether a row scored the live
tree or a frozen window.

## Frozen windows and trials

`tune` (2026-12-10 to 13) and `holdout` (2026-12-14 to 17) hold fixed published
days. A replay groups their reports by the published links, takes names from the
text and links them from an empty tree. Their story vectors stay in the
[state snapshot](topic-tree.md#the-state), so each is encoded once. A level runs
one trial at a time, and the two share up to 20 new questions a night.

**Event join floors.** A candidate moves `link_similarity` or
`anchored_similarity` by 0.02. The run asks only where the candidate tree
differs, and decides once 30 tune cases and every changed join are answered, or
after 14 days. It is adopted only when:

- the interval of its paired B-Cubed F1 gain on `tune` is wholly above zero;
- neither CEAF-e nor events per judged event is surely worse, and the weakest
  link's interval is not wholly below the current one;
- its gain on `holdout`, which no trial chooses against, is not negative.

**Topic clustering.** A candidate is one `topics.sweep` setting. Both sides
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

## Settings

| File | Holds |
| --- | --- |
| `config/topic-quality.json` `judged` | Windows, frozen draws a night, lookback, verdict lag, miss split, margins, trial step, expiry, sizes and topic vetoes, bootstrap |
| `config/topic-metrics.json` `nightly_sample` | How many live cases each kind draws a night |
| `config/judges/content-similarity-judge.json` `tree_cases` | Cases a night, lookback, reasoning budgets, repeat penalty, one prompt file a task |

A night draws about 120 live and 35 frozen cases, plus up to 20 for the trials.
Tree cases run after the pair draw and stop at the shard's deadline; what is
left is asked on a later night.

## Design rationale

**The judge is blind.** Showing the current grouping would let the judge agree
with the system it grades.

**Verdicts are scored two days late.** The council judging a day's cases starts
at 22:00 UTC the next day and runs for hours, so a run scores the council night
two days back, which has finished.

**Names are tested on headlines the namer never read.** A name judged on the
headlines it was written from would score itself. The foil from the nearest
topic catches a name so broad that it covers anything.

**Live joins come from the linker's own decisions.** The tree grows night by
night, so replaying one window from nothing would not give the joins it made.

**One trial a level.** Every new question costs a model call, and two candidates
of one level would split the same nightly budget.

**The committed judge stays the similarity judge.** A second tenant would
duplicate its shard, settle and report code. Its model was compared with two
others on these questions and kept
([readings](../reference/benchmarks/what-candidate-judges-answer-on-tree-questions.md)).

## See also

- [The topic tree](topic-tree.md)
- [Topics, events and consolidated digests](track-topics.md)
- [The LLM-COUNCIL](publishing/llm-council.md)
- [State ledgers](contracts/state-ledgers.md)
