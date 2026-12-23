# Glossary

**Last Updated**: 2026-12-21

The words this project uses for its own machinery, and where each one is defined.

> A **run** turns the pipeline once. It plans **items**, splits them into
> **shards**, and each shard writes a **segment** into the day it records.
> Segments are what a **ledger** is made of, and a ledger is the only memory the
> next run has. A
> **trial run** does all of that with its ledgers off to one side.

That paragraph is the whole machine in four sentences. The table below is for
arriving with one word and wanting the page that owns it.

[taxonomy.md](taxonomy.md) is the sibling of this page and owns the other half
of the vocabulary: the words this project puts on a **story** - vertical, desk,
lens and event. They are not repeated here.

## This page is an index, not a second definition

A word here carries one line and a link. **The link is the definition; this page
is the way in.** A row that grows into a paragraph has started duplicating the
page it points at, and duplication of a term defined elsewhere is the one thing
the concept tier forbids ([../reference/documentation-structure.md](../reference/documentation-structure.md)).

Some words had no written definition anywhere when this page was made - they
lived in a docstring or a field description and nowhere else. Those rows point
at the code, because that is where the definition genuinely is. Moving one into
a doc is a fine change to make; moving it into *this* page is not.

## The words

| Word | What it means | Defined in |
| --- | --- | --- |
| **bucket** | A group of slices the nightly draw weights together: `fully_dissimilar`, `lower_thin`, `middle_coarse`, `upper_thin` or `fully_similar` | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-slices) |
| **canary** | A hostile example planted to test the untrusted-text controls. A **fixed-text canary** sits in config and goes straight to the model; a **planted canary** is a page the real planner and worker process. The **canary day** is a fixture publication used to check the reader surface. A **canary pair**, in the content-similarity judge, is a different thing: see **known-answer pair** | [../architecture/summarize/model-guardrails-canaries.md](../architecture/summarize/model-guardrails-canaries.md) for the fixed-text canaries; `backend/utilities/build_canary_day.py` for the canary day |
| **census** | A ledger that records **every** planned item, pass and fail alike, so a rate has its denominator beside its numerator. `item-health` is the census, and nothing in it is sampled - it is what every rate on every page divides by | `backend/idhazh/contracts/item_health.py` |
| **compaction** | Merging many small files into fewer, which saves files and changes no answer. A gardener `compaction` task moves a door ledger's raw files into one file a day and then one file a month, and deletes what it moved | [../architecture/publishing/ledger-compaction.md](../architecture/publishing/ledger-compaction.md) |
| **council** | The nightly workflow where models read a weighted sample of same-story pairs | [../architecture/publishing/llm-council.md](../architecture/publishing/llm-council.md) |
| **dispatch** | A workflow run somebody started by hand, rather than one the schedule started | [../reference/github-actions.md](../reference/github-actions.md) |
| **drift gate** | Retired on 2026-09-23 with the generated layer it checked. The current tests that bind the frontend's hand copies, and what each proves, are listed in the contract guide | [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md#what-holds-the-copy-in-step) |
| **estimate**, **gap** | The score where a threshold's fitted curve reaches its share level, and that score less where the threshold stood. A night acts on a gap only when it is beyond the ignore range, has stood two nights in a row and rests on enough pairs | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-estimate-and-the-gap) |
| **family** | One top-level folder under `state/` and the ledgers inside it. It carries what is decided for the folder as a whole: its lifecycle status (`active`, `paused` or `retired`), one plain line saying what it holds, and the UTC day it was onboarded. `content-similarity-judge` is one family of many ledgers; most families hold one | [../architecture/contracts/ledger-registry.md](../architecture/contracts/ledger-registry.md); the list is `config/ledgers.json`, and `backend/utilities/ledger_families.py` prints it |
| **fold** | One of the four retention policies: keep the durable total, drop the per-item grain. Compaction uses the same word for what it does to a closed day | [adaptive-pruning.md](adaptive-pruning.md) |
| **hold** | A night that leaves a threshold where it stood. The row says why in one word, `held_because` | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-move) |
| **holdout** | Pairs labelled as one story or separate stories outside the nightly judging loop, so the merge line is checked against labels independent of the nightly verdicts | [../how-to/label-the-similarity-holdout.md](../how-to/label-the-similarity-holdout.md) |
| **ignore range** | A gap between a threshold and its estimate this small or smaller is not acted on | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-move) |
| **item** | One source URL and everything derived from it. The atom of the whole system | [pipeline-loop.md](pipeline-loop.md) |
| **known-answer pair**, **canary pair** | Two summaries whose right answer was decided before the judge saw them, put to the content-similarity judge once a run to check the judge itself. Not the hostile example the **canary** row names | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-known-answer-pairs) |
| **ledger** | A committed file under `state/` that one run writes so a later run can read a fact it found: one row shape, filed one way, at one address. **The directory is a ledger too**: `state/day-metrics/` is the day-metrics ledger, and `state/raw/item-health/` with `state/compact/item-health/` is the item-health ledger. Every ledger sits in exactly one **family**. The pipeline has no memory of its own: every run starts on a fresh machine with a fresh checkout | [../architecture/contracts/state-ledgers.md](../architecture/contracts/state-ledgers.md); which ones exist is `config/ledgers.json` and the code is `backend/idhazh/ledger/` |
| **lower bound threshold**, **upper bound threshold** | The two scores the nightly judge's draw is built around: below the lower, pairs are fully dissimilar, and above the upper, fully similar | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#words-this-page-uses) |
| **merge line** | The selected cluster recipe's `policy.floor_min`, used for joins based on vector similarity. It is not either of the Judge's learned thresholds. | [Membership rule](../architecture/publishing/autotune-content-similarity.md#the-score-and-the-figure-veto) |
| **partition** | One file holding one period of a collection that grows. The directory is the collection and the filename says the period | [partitions.md](partitions.md) |
| **planner** | The TypeScript job that fetches, extracts, sanitizes and selects the day's articles and gives each one a worker. It loads no model | [../architecture/sources/feed-plan-runner.md](../architecture/sources/feed-plan-runner.md) |
| **planner file** | `selected-articles.json`: one run's selection with each article's text and assigned worker. The one hand-off from the planner to the workers and assembly; a workflow artifact, never committed | [../architecture/sources/feed-harvesting.md](../architecture/sources/feed-harvesting.md#the-private-digest-input) |
| **planted canary** | A hostile page that a digest run fetches through the real planner and summarizes with the real worker, so fetch, extraction, the sanitizer and the model are all tested | [../architecture/summarize/model-guardrails-planted-canaries.md](../architecture/summarize/model-guardrails-planted-canaries.md) |
| **reasoning**, **thinking** | The model's hidden work before its answer, which a stage's `reasoning` setting turns off or on. Not the content-similarity judge's **explanation**, the short note it may write after NO or UNCLEAR | [config/model-file.md](config/model-file.md#a-stages-reasoning-setting); the explanation is in [config/content-similarity-judge.md](config/content-similarity-judge.md) |
| **run** | One turn of the pipeline. Its UTC schedule is declared in the digest workflow | [pipeline-loop.md](pipeline-loop.md) |
| **sampling chance** | Usable pairs over available pairs in one slice on one night. A pair's weight is one over it | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-sampling-chance) |
| **scratch config** | A temporary directory holding the model pointer, its named preset and only the settings a trial overrides. Unchanged prompts still come from committed config | [CI model runtime](../reference/ci-model-runtime.md#one-owner-spans-startup-inference-and-shutdown) |
| **seen ledger** | The saved ledger of when each address was first seen, filed by the Python plan for an article whose feed carried no date. No job writes it and no run reads it now; the planner's `discovered-articles` ledger records first sight | [../architecture/contracts/state-ledgers.md](../architecture/contracts/state-ledgers.md#what-each-ledger-answers) |
| **segment** | The rows one writer commits into the day they record, in a file of its own: a raw file the ledger door names for its writer under `state/raw/<ledger>/<YYYY>/<MM>/<DD>/`, or a trace named `<run_id>-<attempt>-<job>-<shard>.jsonl`. Two writers never share a filename, so a lost push race cannot stack two copies of a row | `backend/idhazh/ledger/filenames.py` |
| **shard** | The batch of articles the planner assigns to one worker, so a day's work runs in parallel. `partition.shard_size` is articles per worker | [../architecture/sources/feed-partitioning.md](../architecture/sources/feed-partitioning.md#allocation-and-persistence) |
| **share level** | The same-story share that defines a threshold: 0.05 for the lower one and 0.90 for the upper one. The threshold is the score where the fitted curve reaches it | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-estimate-and-the-gap) |
| **slice** | A narrow range of similarity scores with its own sampling chance, cut anew each night | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-slices) |
| **span** | One timed operation in the telemetry tree | [telemetry.md](telemetry.md) |
| **span rollup** | A month of spans folded to one row per date, run, shard and span name | [telemetry.md](telemetry.md) |
| **stage** | One step of the loop, invocable on its own with a file in and a file out | [pipeline-loop.md](pipeline-loop.md) |
| **thresholds in force** | The two thresholds a night's draw followed: the newest recent `threshold-history` row's, else the configured starts | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-thresholds-in-force) |
| **trial run** | A run that takes production's exact code path and writes its ledgers to `state/<name>/`, or to `state/<name>/<case>/` when it names a case, so it can never be read as a published day. Compaction owns trial ledgers; the gardener's `trials` task reports files beyond its window under each declared trace folder in `config/gardener/trials.json` | `backend/idhazh/contracts/knobs/run.py`, the `run.trial_state_dirname` and `run.trial_case_dirname` fields |
| **widening**, **narrowing** | Moving a threshold out (the lower one down, the upper one up), which makes the ambiguous range larger, or in. Out is fast and in is slow | [../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-move) |
| **work order** | One URL that survived deduplication and was chosen for the day. It is `PlannedItem` in code, built in memory from the planner's file, and nothing but this row calls it a work order | `backend/idhazh/contracts/run_plan.py` |
| **worker** | One `work` job of a digest run: it summarizes and scores the **shard** the planner gave it, on its own machine | [pipeline-loop.md](pipeline-loop.md#one-digest-run-job-by-job) |

## Design rationale

**A third word for these two was retired, and this page is where that is written
down.** It named a thing that already had two names. Measured 2026-09-26:
`ledger` appeared 3,067 times and carried the definition above; `collection`
appeared 307 times and carried its own in [partitions.md](partitions.md); the
retired word appeared 931 times and was **defined nowhere**. CLAUDE.md section
0b settles that kind of tie without a vote - a second name for something that
already has one is deleted rather than replaced.

**Which of the two survivors applies is decided by where the directory sits.**
Under `state/` it is a **ledger**, because something reads it as a later run's
memory. Under `frontend/public/` it is a **collection**, because nothing does -
`frontend/public/digest/<YYYY>/<MM>/<DD>/` is a published tree a reader opens,
not a fact one run left for the next. The two words are not interchangeable and
the test is the reader, never the shape on disk.

Maintainer decision, 2026-09-26. The word is gone from the repository and a test
refuses it by name, because sweeping it out once was not enough - it was swept
out of the plan-docs and came back with the next draft.

**A glossary looks like the register Guardrail #4 forbids, and is not one.**
That guardrail bans a standalone record of a *decision*, because a decision
filed away from the thing it governs is read by nobody. This page files no
decision and defines almost nothing. It answers a question no other page
answers - "I met this word, where do I go?" - which the routing table in
[../agents/bootstrap.md](../agents/bootstrap.md) cannot answer, because that
table routes by what you are changing and a reader holding a strange word does
not yet know what they are changing.

**The one-line-and-a-link rule is what keeps it from rotting.** A register rots
when it becomes the easier place to write. Held to a pointer, this page has
nothing to drift from: if a row disagrees with the page it links to, the row is
wrong and the fix is one line.

**Why the machinery words needed this and the story words did not.** The words
put on a story already had a maintainer page ([taxonomy.md](taxonomy.md)) because a
model is told what each one means, so they had to be written down to be useful.
The machinery words never got that forcing function. When this page was made,
`shard`, `segment`, `ledger`, `canary`, `work order` and `trial run` had no
definitional sentence anywhere in `docs/` - each lived in one docstring, found
only by somebody who already knew which file to open.

## See also

- [taxonomy.md](taxonomy.md) - the other half: the words put on a story.
- [pipeline-loop.md](pipeline-loop.md) - the stages the machinery words describe.
- [partitions.md](partitions.md) - how a growing collection is laid out on disk.
- [../reference/documentation-structure.md](../reference/documentation-structure.md) - which page a new statement belongs on.
