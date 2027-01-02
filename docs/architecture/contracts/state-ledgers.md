# The ledgers under state/

**Last Updated**: 2027-01-02

`state/` is the only memory this pipeline has. Every run starts on a fresh machine with a fresh checkout, so anything one run needs to tell the next is committed (CLAUDE.md Guardrail #1). This page says what each committed ledger answers and why it files at the grain it does.

Three neighbours own the rest of the question. [schemas.md](schemas.md) owns the shape of a row and the rule that decides a grain. [../../concepts/partitions.md](../../concepts/partitions.md) owns what counts as a day file and a month name. [ledger-registry.md](ledger-registry.md) owns which ledgers exist, where each one sits, and the check that stops the build when the code and `config/ledgers.json` disagree. This page is the per-ledger answer: this ledger, this grain, this reason.

Every raw ledger here is append-only. Planner health records run/work-day
facts, not rotating snapshots. Item health keeps the original per-item rows
through each lossless compaction period.

## A ledger partitions only when its read carries a time window

A window lets the reader name the files it wants and skip the rest. Without one every file is opened anyway, and splitting the ledger buys no read time at all. The rule is [schemas.md](schemas.md); `state/raw/feed-retirements/` and `state/raw/visual-prunes/` are the declared exceptions, and they are named below with what they bought instead.

**The day grain buys the same two things everywhere it appears.** A run writes one day, so two runs collide on a file only when they are the same day. And taking a day back off the record is one `rm` rather than an edit inside a shared file, which an append-only ledger cannot express.

## What each ledger answers

| Ledger | Answers | Grain | Read window |
| --- | --- | --- | --- |
| `state/raw/seen/<YYYY>/<MM>/<DD>/<file_id>.parquet` | When did the plan first see this address, for an article whose feed carried no date? Rows already filed under the run's digest date, the newest from 2026-12-08; no job files a new one and no run reads one. The Data explorer may offer them | raw and compact | none; `collect.seen_window_days` is the fewest days its compaction may keep, and the number of days of it that the assemble step stages as input |
| `state/raw/published/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Have we already run this? One file per assemble job | raw and compact | `collect.published_window_days` |
| `state/raw/feed-health/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is this source still working? One row per feed per run, in files already filed, the newest from 2026-12-08; no job files a new one | raw and compact | the console band's window of the newest days |
| `state/raw/item-health/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did every planned item do? One row per planned item per run, one file per writer | raw and compact | the console window, through compact indexes |
| `state/raw/feed-retirements/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is this address gone for good? A row files under the day the address was retired; no job files one, and the committed ledger holds none | raw and compact | the whole tree |
| `state/raw/visual-prunes/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is the picture backlog shrinking? One file per run | raw and compact | the whole tree |
| `state/raw/visual-design-attempts/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each actual visual-design attempt request and deliver, or why did it refuse? Includes none and render failure | raw and compact, lossless | named UTC days within the configured retention window |
| `state/raw/gardener/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each gardener task see, take and leave at one wake? One file per shard | raw and compact | none yet |
| `state/raw/run-shards/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How many shards did the manifest record for this run? Only date, run identity and nullable count | raw and compact | the widest console window |
| `state/raw/story-clusters/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which grouping counts, UUID lifecycle changes and clustering/topology/guardrail/runtime rollups did Assembly accept on each `(date, observation_revision)` run? Filed by `services/cluster-stories` via `@idhazh/ledger-file-writer`. See [Cluster observations](ledger-registry.md#cluster-observations) | raw and compact | named UTC dates within configured retention |
| `state/raw/story-grouping/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Historical grouping counts and provenance, with no UUID, article or pair data | raw and compact, read-only | named UTC dates within configured retention |
| `state/raw/council-run-records/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which step ran for each hosted judge, how it ended and what it cost | raw and compact | the judged UTC day |
| `state/raw/feed-ingest-plan/discovered-articles/<YYYY>/<MM>/<DD>/<file_id>.parquet` | When was this canonical URL first seen globally? | raw and compact | configured named discovery days |
| `state/raw/feed-ingest-plan/selected-articles/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which metadata, scores and assignments did one selection produce? No article bodies | raw and compact | named run/day |
| `state/raw/feed-ingest-plan/feed-health-state/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What actual work did one run/attempt/feed do on this UTC day? | raw and compact | independent lifecycle, reliability and request windows |
| `state/raw/feed-ingest-plan/plan-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did one execution finish, including empty or partial results? | raw and compact | named run/day |
| `state/raw/pages-publications/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each Pages publication run decide, build, and deploy (including skips, cancellations, and failures)? | raw and compact | Operations and Data Explorer windows |
| `state/raw/live-telemetry-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How many ledgers did each Live telemetry run pack, skip, or set aside? | raw and compact | Operations and Data Explorer windows |
| `state/raw/model-guardrails/canary-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did the live summarizer model and sanitizer produce on each polluted canary input, including planted pages the planner refused (`rejected_at_intake`)? | raw and compact | named UTC day (`model-guardrails-judge` lookback) and the planted-canary lookback (`model_guardrails_canary_lookback_days`) |
| `state/raw/model-guardrails/canary-verdicts/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Did the cross-family council judge grade each canary run CLEAN, DERAILED, HIJACKED, SKIPPED, or REFUSED, and did self-checks pass? | raw and compact | Data Explorer window and judge lookback |
| `state/raw/top-stories/selected-top-stories/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which front-page Top stories each assemble run selected, each lead's 0-to-1 score with its five parts and newsroom counts, attribution and digest provenance; rows scored before the 0-to-1 score hold the earlier parts instead; zero rows on zero-lead runs and no article prose | raw and compact | Data Explorer window and assemble run replay |
| `state/raw/top-stories/selection-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | One per-run Top stories funnel, multi-outlet recall, closed refusal, overflow and cap-tax boundary summary per assemble run, including zero-lead and legacy-fallback runs; no article prose | raw and compact | Data Explorer window and assemble run replay |
| `state/raw/thinkle-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did one daily Thinkle run screen, read and write about, how was it judged, and what did it cost? One row per run holding the items the pick read; never the words it wrote | raw and compact | the console window and `repeat_days` |
| `state/raw/summary-quality-judge/summary-quality-ratings/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How did sampled published summaries rate against their source articles, and did the judge catch the faults planted for its self-check? One row per drawn article and one self-check row a council run ([rules](#summary-quality-ratings)) | raw and compact | the judged days a reader names, and the Data Explorer window |
| `state/raw/topic-metrics/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did one Track topics run measure about its topics, events and story clusters, or a council night measure about its tree judging? One row per metric of [`config/topic-metrics.json`](../track-topics.md#the-topic-metrics) | raw and compact | the report's `trend_days`, the console's Topics tab window and the Data Explorer window |
| `state/raw/topic-tree-cases/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which [topic-tree questions](../topic-tree-judging.md) did a run draw, with what chance, and for which window? One row per case, planted cases included | raw and compact | the judge's `tree_cases.lookback_days` and the topic run's `judged.lookback_days` |
| `state/raw/topic-tree-verdicts/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How did the judge answer each case both ways round? One row per case a council run answered | raw and compact | the same two lookbacks |
| `state/raw/tree-setting-trials/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which event join floor is waiting, held or in force, and what did it gain? One row per state of a trial | raw and compact | the topic run's `judged.lookback_days` and the Topics tab's widest window |
| `state/topic-tree-view/view.json` | What do the Topics tab's lineage, event threads and newest judged story clusters draw? One file, replaced by each night's topic run | tree | the [Topics tab](../publishing/what-the-topics-tab-draws.md), and the next run for events that left the tree |
| `state/raw/topic-quality/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How good were one Track topics run's topics and event links? Retired: `topic-metrics` replaced it and no job writes it | raw and compact, read-only | the Data Explorer window |

Visual attempts are not a census of planned stories or published pictures.
The [registry entry](ledger-registry.md#visual-design-attempts) defines their
exact decision identity, worker write point and publication ownership.
No console surface, human keep-rate claim or aggregate store is implied.

Harvest receipts answer what one published attempt verified about corpus
changes and assessed input. They file under
`state/raw/harvest-corpus-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` and are read
by named UTC days and covering compact periods. Their
[registry entry](ledger-registry.md#harvest-corpus-runs) owns identity and retention.
The producer's `CorpusObservation` supplies the scalar cells, except its
private `git_sha`; the normal file envelope retains writer revision provenance.
`prepared` is private evidence, never an `applied` public row. Only publication
of the matching verified candidate can claim applied counts.

An assessed empty batch is `no_eligible_articles`; confirmed missing input is
`no_input`; eligible input adding nothing is `unchanged`. Historical
`monthly_limit_reached` and `no_older_articles` describe the retired monthly
allowance; rolling receipts leave those monthly fields null. An obsolete candidate is
`corpus_changed`. A failed collection may record `failed` alongside a valid
digest. No terminal evidence or no landed receipt means no public observation,
not an invented failure.

The squash of `main`'s history is not a receipt ledger: Gardener writes the separate
`MainHistorySquashCheckpoint` at `<dataset_root>/squash-main-history.meta.json`. Its only observation
is the nullable UTC day of the last completed cleanup; it carries no article
counts or monthly replacement policy. See
[Gardener](../publishing/idhazh-gardener.md) for the leased history operation.

Counts and bytes remain null unless verified; known counts balance as
`rows_after = rows_before + new_rows - evicted_rows`. Truncation counts eligible
bodies, not extraction failures. Month progress belongs to the unchanged or
landed snapshot's own month, never a relabelled current month. The five age
cells give the held articles' days since admission, and are empty on older rows
and when the corpus was not read.

The five planner ledgers are declared, read, written and file-validated by
TypeScript. Python has no planner row or stage model. The Gardener's compaction
validates and packs each named period of them with the TypeScript writer in
`packages/ledger-file-writer`.

The planner's `selected-articles.json` is how the day's selection reaches the
stages after it. It is a workflow artifact, never committed, that the work and
assemble jobs download by its artifact id; a worker takes the articles whose
`worker_assignment` is its shard. No step names a run to find its plan and none
reads a stored plan; the [design rationale](#design-rationale) says why no
ledger holds a copy.

The council save job files each judged date's run records through the ledger
door. Each row names the step and part, while the envelope names the save job,
attempt and council run. A retry therefore replaces the earlier attempt when
the reader settles rows by `unit_id`. A raised unit files `outcome=failed` and
`fault=raised`; all other outcomes have an empty fault. Earlier rows load with
no fault. Exception details are not persisted. The
[council's recording rule](../publishing/llm-council.md#the-venue-keeps-its-own-record-of-every-unit-it-ran)
owns collection, recording failures and isolated trials.

The five planner formats have no snapshot head, revision chain or separate
score ledger. [The field reference](../../reference/feed-planner-ledgers.md)
defines their identities, captured values, counters and independent windows.
One selected-text artifact supplies summarizer input but is not a sixth
committed ledger. The older `feed-health` ledger and the public health JSON are
separate from these formats.

The run-shards ledger publishes `RunRecord.shards` exactly. Digest Publisher
files changed counts in the same batch as the staged manifest. An absent count
stays null; observed hosts, shard indexes and current configuration never fill it.
The last numeric record for a run survives a later unknown. The
`compact-run-shards` task and normal site copy publish packed and unpacked days;
whole manifests are not added to the published ledger set.

Before filing counts, the writer settles the named day's compact rows and
pending raw corrections with their original filing provenance. A correction
back to the packed value is still filed if a different count is pending.
Repeating a pending count files nothing; an unknown never erases a number.

The saved `feed-health` record under `state/compact/feed-health/` has no published mirror; the one that existed until 2026-09-16 was never fetched. The Voices page reads the planner's `feed-health-state` instead.

`state/raw/item-health/` is the fastest-growing ledger in the table above. The
console reads compact rows through the registry-bound query door and compact
indexes; new raw rows wait for compaction. There is no monthly public telemetry
projection.

`state/raw/feed-retirements/` has no time bound, because a retirement is permanent, and no code reads it now. It files by day anyway, for the reason the section on the two whole-read ledgers gives below. It is also the smallest: no job files a row and the committed ledger holds none.

## The gardener

`state/raw/gardener/` is the first ledger born under the two roots the ledger door files into. Each gardener shard writes one file a wake through `persistLedger` in `packages/ledger-file-writer`, holding one `CollectionPruneRow` per task it ran - a dry run included - and lands it itself ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md)). A row names the task, the run, the attempt, the job and the shard that wrote it, what the pass saw and took, why it stopped, the task's own wall clock, the instant the shard finished working, and `downloaded_bytes`, what the shard downloaded for its tasks to read, which is empty on a row a hand run wrote because a hand run downloads nothing. The `cone_bytes` column is retired: new rows leave it empty, because no shard weighs the folders its tasks own, and older rows keep their reading. A compaction's row also carries `stored_bytes`, the size of the data files its ledger's compact indexes name, and a `traces` or `digest-fragments` row the size of the days its window keeps ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md#the-record) says when it is empty). A row of `workflow-artifacts`, or of the removed `workflow-runs` task, also carries `handled_through`, the newest UTC day its walk has handled every member through; every other task's row leaves it empty. A row of a pass that stopped for a fault names it in `fault`, one closed word, and `recovered` lists every fault a pass recorded instead of stopping, one note a period or member; both are empty on a row written before 2026-10-07. The 2026-10-09 contract adds `manual-action` as a failed fault for the eight named compaction refusals; older rows read unchanged, `raised` stays the word for defects and unclassified failures, and the existing deferred faults stay green ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md#the-record)).

One task reads it: `workflow-artifacts` reads its own rows of the last `mark_lookback_days` UTC days, by named day, to find where its last walk stopped ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md#the-collection-tasks)). It files at the `raw-and-compact` grain; what `prefix` means for that grain, and which builders refuse it, is [ledger-registry.md](ledger-registry.md#a-ledger-under-the-two-roots).

## Summary quality ratings

`summary-quality-ratings`, in its own family `summary-quality-judge`, files under the day it judged. A row is keyed on `(date, run_id, item_id, digest_run_id, case_kind)`: `run_id` is the council run and `digest_run_id` the run that wrote the summary, so a second council run of one day keeps its own rows, and the latest attempt of a run replaces its earlier one. The [row contract](../../../packages/common-contracts/src/schemas/summary-quality-rating-row.schema.ts) declares every column, and [the level names](../../../packages/common-contracts/src/declare-summary-quality-levels.ts) say what 2, 1 and 0 mean.

Nothing another record holds is copied, and no URL is stored. Join on `(item_id, digest_run_id)`: the headline and publisher name come from the published day; the publisher ID, summarizer model and word counts from `item-health`; the HHEM band from the `summary-quality-evals` row with the highest `summary_attempt`.

A reader takes each date's latest run, and counts its article rows only when that run is trusted: its self-check row scores high on all four and misses no planted fault, and a fault never judged counts as missed. A reason naming a web address, email address or phone number is stored empty.

## The published ledger follows published work

The published ledger files by the day the published tree itself uses. The assemble job files one raw file under `state/raw/published/` for the day its own rows name, and writes no other day.

Its read carries `collect.published_window_days`, which the committed config sets to 730, or two years: the planner names the days in range and reads those days and no others, and it accepts no unbounded cover. Story clustering's read of the same ledger also accepts `-1`, which walks from the first ledger year. **The day grain is what makes a finite cover possible**: a reader opens the days its window names and skips the rest.

Daily size follows the work actually published across runs. There is no daily
publication count ceiling; scheduled triggers live in
[the digest workflow](../../../.github/workflows/digest.yml).

## Why the two whole-read ledgers file by day anyway

`state/raw/feed-retirements/` and `state/raw/visual-prunes/` are the declared exceptions to the partition rule. Neither read will ever carry a window, so the layout buys them no read time at all.

What it buys is what the ledger door buys every ledger that goes through it ([persistence.md](persistence.md)): each writer files a file of its own, so two runs never write one file and neither tree needs a merge driver, and taking a day back off the record is one `rm` of that day's folder. Five cleanup rows a day for ever is a collection that grows, and a collection that grows here takes the layout every other growing one has.

A cleanup row is written on every run, including the runs where the policy is switched off and there is nothing to clean. A report of "nothing to do" is what makes the day the policy starts working visible.

## A missing file is an answer, not a failure

No reader fails on a missing file. A fresh clone has no history, and a run with no history is a run where nothing was published and no feed has a record yet - which is exactly what an empty result says.

Callers pass the state directory and never the file name. The layout is one fact, and it lives in `config/ledgers.json`, which [ledger-registry.md](ledger-registry.md) explains.

## Design rationale

**The planner's file is the plan's only home, and no job re-checks it.** `selected-articles.json` goes from the planner to the workers and to assembly as a workflow artifact, and each reader validates the file it is given. A ledger copy would serve only a job that cannot download the artifact, and a copy found by run identity could be another run's plan; a job that downloads one artifact by its id needs neither the copy nor the lookup. A checksum, commit, attempt or stored-plan comparison between jobs could only fail a run whose file is sound, so there is none. The pipeline-tests rig writes the same planner format from the pages it draws, so its runners read a file as a production worker does.

**The summary quality judge keeps one ledger, and keeps its reasons.** Everything it records about a night is per row, in config or in the logs, so a second ledger for night facts would add a schema, a compaction and consent for one row a night. The self-check is one row a run, written first, so a night that draws nothing still leaves a trace; one row per planted fault would be seven rows a night for one verdict. A reason is kept because once the article leaves the corpus nothing else says why a rating fell.

## See also

- [ledger-registry.md](ledger-registry.md) - which ledgers exist, where each one sits, and the check that stops the build when the code and `config/ledgers.json` disagree.
- [persistence.md](persistence.md) - the ledger door: parquet and JSON lines under `state/raw/` and `state/compact/`, and how the engine is swapped.
- [schemas.md](schemas.md) - the shape of a row, and the rule that decides whether a ledger partitions.
- [../../concepts/partitions.md](../../concepts/partitions.md) - what counts as a day file and a month name, and how a collection changes grain.
- [../../concepts/adaptive-pruning.md](../../concepts/adaptive-pruning.md) - what happens to these rows as they age.
- [../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [../publishing/retention.md](../publishing/retention.md) - the windows that empty them again.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - where a measured number carries its hardware and date.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #1, Guardrail #12, section 2.
