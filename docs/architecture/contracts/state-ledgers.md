# The ledgers under state/

**Last Updated**: 2026-12-11

`state/` is the only memory this pipeline has. Every run starts on a fresh machine with a fresh checkout, so anything one run needs to tell the next is committed (CLAUDE.md Guardrail #1). This page says what each committed ledger answers and why it files at the grain it does.

Three neighbours own the rest of the question. [schemas.md](schemas.md) owns the shape of a row and the rule that decides a grain. [../../concepts/partitions.md](../../concepts/partitions.md) owns what counts as a day file and a month name. [ledger-registry.md](ledger-registry.md) owns which ledgers exist, where each one sits, and the check that stops the build when the code and `config/ledgers.json` disagree. This page is the per-ledger answer: this ledger, this grain, this reason.

Every raw ledger here is append-only; `state/day-metrics/` instead rewrites a
day's record when that day is corrected. Planner health records run/work-day
facts, not rotating snapshots. The item-health summary is derived from a whole
month, then filed as raw daily summary rows and packed later.

## A ledger partitions only when its read carries a time window

A window lets the reader name the files it wants and skip the rest. Without one every file is opened anyway, and splitting the ledger buys no read time at all. The rule is [schemas.md](schemas.md); `state/raw/feed-retirements/` and `state/raw/visual-prunes/` are the declared exceptions, and they are named below with what they bought instead.

**The day grain buys the same two things everywhere it appears.** A run writes one day, so two runs collide on a file only when they are the same day. And taking a day back off the record is one `rm` rather than an edit inside a shared file, which an append-only ledger cannot express.

## What each ledger answers

| Ledger | Answers | Grain | Read window |
| --- | --- | --- | --- |
| `state/raw/seen/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How old is this? - for an article whose feed carried no date. One file per plan job | raw and compact | `collect.seen_window_days` |
| `state/raw/published/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Have we already run this? One file per assemble job | raw and compact | `collect.published_window_days` |
| `state/raw/feed-health/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is this source still working? One row per feed per run, one file per plan job | raw and compact | `HEALTH_WINDOW_DAYS` |
| `state/raw/item-health/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did every planned item do? One row per planned item per run, one file per writer | raw and compact | the console window, through compact indexes |
| `state/raw/item-health-summary/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What is left of an item-health month. One row per date and stage, filed through the ledger door | raw and compact | the folded month |
| `state/raw/feed-retirements/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is this address gone for good? One file per writer, under the day the address was retired | raw and compact | the whole tree |
| `state/raw/visual-prunes/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Is the picture backlog shrinking? One file per run | raw and compact | the whole tree |
| `state/raw/visual-design-attempts/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each actual visual-design attempt request and deliver, or why did it refuse? Includes none and render failure | raw and compact, lossless | named UTC days within the configured retention window |
| `state/raw/gardener/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each gardener task see, take and leave at one wake? One file per shard | raw and compact | none yet |
| `state/raw/digest/run-plan/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What plan did the day hand to its later stages? One row per plan execution | raw and compact | the named UTC day |
| `state/raw/run-shards/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How many shards did the manifest record for this run? Only date, run identity and nullable count | raw and compact | the widest console window |
| `state/raw/story-clusters/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which grouping counts and UUID changes did Assembly accept with the digest? See [Cluster observations](ledger-registry.md#cluster-observations) | raw and compact | named UTC dates within configured retention |
| `state/raw/story-grouping/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Historical grouping counts and provenance, with no UUID, article or pair data | raw and compact, read-only | named UTC dates within configured retention |
| `state/raw/council-run-records/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which step ran for each hosted judge, how it ended and what it cost | raw and compact | the judged UTC day |
| `state/raw/feed-ingest-plan/discovered-articles/<YYYY>/<MM>/<DD>/<file_id>.parquet` | When was this canonical URL first seen globally? | raw and compact | configured named discovery days |
| `state/raw/feed-ingest-plan/selected-articles/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which metadata, scores and assignments did one selection produce? No article bodies | raw and compact | named run/day |
| `state/raw/feed-ingest-plan/feed-health-state/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What actual work did one run/attempt/feed do on this UTC day? | raw and compact | independent lifecycle, reliability and request windows |
| `state/raw/feed-ingest-plan/plan-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did one execution finish, including empty or partial results? | raw and compact | named run/day |
| `state/raw/pages-publications/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did each Pages publication run decide, build, and deploy (including skips, cancellations, and failures)? | raw and compact | Operations window (31d daily + 3m monthly) |
| `state/raw/live-telemetry-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | How many ledgers did each Live telemetry run pack, skip, or set aside? | raw and compact | Operations window (31d daily + 3m monthly) |
| `state/raw/model-guardrails/canary-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | What did the live summarizer model and sanitizer produce on each polluted canary input, including planted pages the planner refused (`rejected_at_intake`)? | raw and compact | named UTC day (`model-guardrails-judge` lookback) and the planted-canary lookback (`model_guardrails_canary_lookback_days`) |
| `state/raw/model-guardrails/canary-verdicts/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Did the cross-family council judge grade each canary run CLEAN, DERAILED, HIJACKED, SKIPPED, or REFUSED, and did self-checks pass? | raw and compact | Data Explorer window and judge lookback |
| `state/raw/top-stories/selected-top-stories/<YYYY>/<MM>/<DD>/<file_id>.parquet` | Which front-page Top stories each assemble run selected, their scoring signals, attribution and digest provenance; zero rows on zero-lead runs and no article prose | raw and compact | Data Explorer window and assemble run replay |
| `state/raw/top-stories/selection-runs/<YYYY>/<MM>/<DD>/<file_id>.parquet` | One per-run Top stories funnel, multi-outlet recall, closed refusal, overflow and cap-tax boundary summary per assemble run, including zero-lead and legacy-fallback runs; no article prose | raw and compact | Data Explorer window and assemble run replay |

The seen ledger has no published mirror at all, so unlike the two health ledgers there is no second grain anywhere near it.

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
`no_input`; eligible input adding nothing is `unchanged`. An exhausted monthly
allowance is `monthly_limit_reached`, while an allowance with no remaining
opening residents is `no_older_articles`. An obsolete candidate is
`corpus_changed`. A failed collection may record `failed` alongside a valid
digest. No terminal evidence or no landed receipt means no public observation,
not an invented failure.

Corpus history cleanup is not a receipt ledger: Gardener writes the separate
`CorpusSquashCheckpoint` at `<dataset_root>/corpus-squash.meta.json`. Its only observation
is the nullable UTC day of the last completed cleanup; it carries no article
counts or monthly replacement policy. See
[Gardener](../publishing/idhazh-gardener.md) for the leased history operation.

Counts and bytes remain null unless verified; known counts balance as
`rows_after = rows_before + new_rows - evicted_rows`. Truncation counts eligible
bodies, not extraction failures. Month progress belongs to the unchanged or
landed snapshot's own month, never a relabelled current month.

The four planner ledgers are declared, read, written and file-validated by
TypeScript. Python has no planner row or stage model. The Python gardener keeps
its scheduler and generic compact-index records, then delegates planner row
validation and compaction to the TypeScript writer for each named period.

The run-plan ledger is how a plan reaches the stages after it. The plan stage
files one row per run through the ledger door. In the daily workflow the plan
job hands that day's folder of plans to the work and assemble jobs as the
`plan` artifact, because each of them checks out the commit its run started
from, which is older than the plan. Every later step names its run with
`--execution` and reads that run's plan: two runs of one day can overlap, so
the newest plan of the day can be the other run's. Without `--execution` a
read-only stage can read the newest saved plan of the day. Do not rely on that
fallback when runs can overlap.

**Run-plan cutover.** Before deploying the layout that removes `source_form`,
stop new digest and recovery dispatches and drain old runs, including any
needed recovery under the old revision. Let any active run-plan compaction
finish. Deploy the registry, workflow and compaction declaration together,
then resume dispatches. New planning, workers, assembly and compaction use
the registry's `digest/run-plan` prefix under both storage roots. Recovery
rejects pre-cutover plan artifacts even if they contain no items.
`state/raw/run-plan/` and `state/compact/run-plan/` stay in place as history;
there is no migration or fallback read.

The council save job files each judged date's run records through the ledger
door. Each row names the step and part, while the envelope names the save job,
attempt and council run. A retry therefore replaces the earlier attempt when
the reader settles rows by `unit_id`. A raised unit files `outcome=failed` and
`fault=raised`; all other outcomes have an empty fault. Earlier rows load with
no fault. Exception details are not persisted. The
[council's recording rule](../publishing/llm-council.md#the-venue-keeps-its-own-record-of-every-unit-it-ran)
owns collection, recording failures and isolated trials.

The four planner formats have no snapshot head, revision chain or separate
score ledger. [The field reference](../../reference/feed-planner-ledgers.md)
defines their identities, captured values, counters and independent windows.
One selected-text artifact supplies summarizer input but is not a fifth
committed ledger. The global Python health family and its public JSON remain
unchanged.

The run-shards ledger publishes `RunRecord.shards` exactly. Assemble files the
counts after its final manifest write. An absent count stays null; observed
hosts, shard indexes and current configuration never fill it. Historical
backfill reads one named daily manifest at a time over explicit inclusive UTC
bounds. The last numeric record for a run survives a later unknown. The
`compact-run-shards` task and normal site copy publish packed and unpacked days;
whole manifests and plans are not added to the published ledger set.

Before filing counts, the writer settles the named day's compact rows and
pending raw corrections with their original filing provenance. A correction
back to the packed value is still filed if a different count is pending.
Repeating a pending count files nothing; an unknown never erases a number.

The console reads the feed record at build time from its packed files under `state/compact/feed-health/`, so the Voices page stops at the newest packed day. There is no published mirror; the one that existed until 2026-09-16 was never fetched.

`state/raw/item-health/` is the fastest-growing ledger in the table above. The
console reads compact rows through the registry-bound query door and compact
indexes; new raw rows wait for compaction. There is no monthly public telemetry
projection. Backend windowed reads still use `ledger.load_days`
([persistence.md](persistence.md#reading-a-whole-ledger)).

`state/raw/feed-retirements/` is read whole because a retirement has no time bound. It files by day anyway, for the reason the section on the two whole-read ledgers gives below. It is also the smallest: a row is written only when a server has reported one address permanently gone on five distinct runs, and none had been written when it moved under `state/raw/` on 2026-09-28.

## The gardener

`state/raw/gardener/` is the first ledger born under the two roots the ledger door files into. Each gardener shard writes one file a wake through `ledger.persist`, holding one `CollectionPruneRow` per task it ran - a dry run included - and lands it itself ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md)). A row names the task, the run, the attempt, the job and the shard that wrote it, what the pass saw and took, why it stopped, the task's own wall clock, the instant the shard finished working, and `cone_bytes`, what the folders the shard owns weighed at the commit it checked out, beside `downloaded_bytes`, what the shard downloaded for its tasks to read - both empty on a row a hand run wrote, because a hand run weighs nothing. A row of `workflow-runs` or `workflow-artifacts` also carries `handled_through`, the newest UTC day its walk has handled every member through; every other task's row leaves it empty. A row of a pass that stopped for a fault names it in `fault`, one closed word, and `recovered` lists every fault a pass recorded instead of stopping, one note a period or member; both are empty on a row written before 2026-10-07. The 2026-10-09 contract adds `manual-action` as a failed fault for the eight named compaction refusals; older rows read unchanged, `raised` stays the word for defects and unclassified failures, and the existing deferred faults stay green ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md#the-record)).

Two tasks read it: `workflow-runs` and `workflow-artifacts` each read their own rows of the last `mark_lookback_days` UTC days, by named day, to find where their last walk stopped ([../publishing/idhazh-gardener.md](../publishing/idhazh-gardener.md#the-collection-tasks)). It files at the `raw-and-compact` grain; what `prefix` means for that grain, and which builders refuse it, is [ledger-registry.md](ledger-registry.md#a-ledger-under-the-two-roots).

## The published ledger sizes from the ceiling, not from today

The published ledger files by the day the published tree itself uses. The assemble job files one raw file under `state/raw/published/` for the day its own rows name, and writes no other day.

Its read carries `collect.published_window_days`, and the committed config sets that to `-1`. So today every day is read, one held month at a time, and the answer is every address ever published. **The day grain is what makes a finite cover possible at all**: it names the days in range and reads those days and no others. Until a window is set, the grain buys a file of its own for every writer, and not a faster read.

Size it from the configured ceilings. The per-run and per-day limits live in
[`config/idhazh.json`](../../../config/idhazh.json), and the scheduled triggers
live in [the digest workflow](../../../.github/workflows/digest.yml). The
published ledger's maximum daily size follows the configured day ceiling.

The whole read folds one held month into the answer before it reads the next, whatever the history holds. `backend/tests/test_ledger.py::test_the_unbounded_cover_reads_one_held_month_at_a_time` builds six months and checks that the unbounded path asks for each held month. This is a behavior check, not a peak-memory measurement. See [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md).

## The item-health summary keeps a month but files through the door

`state/raw/item-health-summary/` is what is left of an item-health month once the `full-grain` series of `config/gardener/telemetry-aggregate.json` has passed: one row per date and stage, folded by `retention.compact_month`, filed through `ledger.persist`, and packed later under `state/compact/item-health-summary/`.

The month is still the decision boundary: one raw file of this ledger in a month means that month has been summarised. The files are not rewritten in place. A second run sees the raw summary file and leaves the month alone.

The fold adds fetch, extract and summarize time per row, as `ItemHealthSummaryRow` says. `analyze_ms`, which rows carry from 2026-11-17, is left out: it was 0.6 to 0.8 s an item on the first production run, and adding it would change what every folded month's figures mean, so it waits for a version stamp on `ItemHealthSummaryRow`. The first month that holds it folds in 2028, when the 14-month `full-grain` window has passed it.

## Why the two whole-read ledgers file by day anyway

`state/raw/feed-retirements/` and `state/raw/visual-prunes/` are the declared exceptions to the partition rule. Neither read will ever carry a window, so the layout buys them no read time at all.

What it buys is what the ledger door buys every ledger that goes through it ([persistence.md](persistence.md)): each writer files a file of its own, so two runs never write one file and neither tree needs a merge driver, and taking a day back off the record is one `rm` of that day's folder. Five cleanup rows a day for ever is a collection that grows, and a collection that grows here takes the layout every other growing one has.

A cleanup row is written on every run, including the runs where the policy is switched off and there is nothing to clean. A report of "nothing to do" is what makes the day the policy starts working visible.

## A missing file is an answer, not a failure

No reader fails on a missing file. A fresh clone has no history, and a run with no history is a run where nothing was seen, nothing was published and no feed has a record yet - which is exactly what an empty result says.

Callers pass the state directory and never the file name. The layout is one fact, and it lives in `config/ledgers.json`, which [ledger-registry.md](ledger-registry.md) explains.

## Design rationale

**A plan has one home, and every step after the plan names the run whose plan it reads.** Maintainer decision, 2026-10-04. Until that day the plan job wrote `backend/var/run/<date>/plan.json` and handed it to the later jobs as the `plan` artifact. The plan then moved into the run-plan ledger, but the workflow still uploaded the old file, so every daily run from 18:12 UTC that day failed in the plan job. Two repairs were weighed. Writing `plan.json` again beside the ledger row was the smaller change, and it kept two copies of every plan. The ledger was made the only copy instead: the artifact carries the ledger's folder for the day, so a plan whose push lost a race still reaches the workers, and `--execution` keeps a step from reading another run's plan out of that folder or out of a newer tip. The bench cuts its plan by filing the cut under the plan stage's own writer, which a read takes as the newer file. The pipeline-tests rig draws its plan in one job and runs it under one trial folder per test case, so the draw travels as a plan file and each runner files it into its own folder before any stage reads it.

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
