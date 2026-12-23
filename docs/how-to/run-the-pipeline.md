# How the pipeline runs

**Last Updated**: 2026-12-23

What each production stage does, what it writes, and where it runs. Model
inference runs in GitHub Actions; local inference is not supported.

## The three stages

Each takes a file and writes a file, which is what lets the middle one be
sharded across disposable machines and re-run cheaply. A stage that only works
as part of the whole is a stage nobody can debug.

| Stage | Does | Needs the network | Needs a model |
| --- | --- | --- | --- |
| planner | Fetches, extracts and selects the day's articles, assigns each to a worker and writes `selected-articles.json`. It is the TypeScript feed planner, not a Python command | yes | no |
| `work` | Reads that file, takes the articles assigned to its shard, then labels, summarizes and scores them without refetching | model services only | yes |
| `assemble` | Reads the same file, collects whatever finished, publishes it, appends the ledger | no | no |

The production `Content refresh` workflow runs the three stages in order.
Use the [Pipeline tests workflow](../reference/github-actions.md#pipeline-tests)
to exercise production stages with the configured article cases in
`config/pipeline-tests.json`. Both paths run their own model server in CI.

Do not run inference locally. The project does not support local model inference;
article text must go only to a model process controlled by the operator
([../../CLAUDE.md](../../CLAUDE.md) Guardrail #11).

## Useful flags

The scheduled Work job validates the planner selection and its authoritative
matrix before starting its model. An empty trailing shard skips model startup.
See [the Work preflight](../architecture/sources/feed-partitioning.md#named-history-and-proof)
for the identity checks.

| Flag | For |
| --- | --- |
| `--date YYYY-MM-DD` | Re-run a specific day. Defaults to today, UTC. |
| `--execution N` | Name the execution a `fingerprint` row is filed under. CI passes the GitHub run id. Work, record and assemble take their run id from the planner's file. |
| `--selected-articles PATH` | The planner's `selected-articles.json`. Work, record and assemble require it and read it as given. |
| `--shard N` | Take the articles the planner assigned to worker N. |
| `--no-faithfulness` | Skip the scorer. The digest still publishes; **the eval ledger stays empty.** |
| `--config PATH` | Point at a different `config/` directory. |

## Where things land

| Path | What | Committed |
| --- | --- | --- |
| `selected-articles.json` | The planner's selection with each article's text and worker; a workflow artifact | no |
| `backend/var/run/<date>/items/*.json` | Per-item article, summary and eval | no - gitignored |
| `frontend/public/digest/<YYYY>/<MM>/<DD>/` | `digest.json` and `run.json` | **yes** |
| `state/raw/summary-quality-evals/<YYYY>/<MM>/<DD>/` | One row per scored item, packed later under `state/compact/summary-quality-evals/` | **yes** |
| `state/raw/feed-ingest-plan/discovered-articles/<YYYY>/<MM>/<DD>/` | First sight of every address, so an undated article still has an age, packed later under `state/compact/feed-ingest-plan/discovered-articles/` | **yes** |
| `state/raw/published/<YYYY>/<MM>/<DD>/` | Every address that reached a digest, so nothing runs twice, packed later under `state/compact/published/` | **yes** |
| `state/raw/feed-ingest-plan/feed-health-state/<YYYY>/<MM>/<DD>/` | Current feed outcomes and lifecycle evidence | **yes** |
| `state/raw/feed-health/`, `state/raw/feed-retirements/` and `state/raw/seen/` | Saved Python observations, endpoint retirements and first-sight rows | **historical** |
| `state/raw/item-health/<YYYY>/<MM>/<DD>/` | What every planned item did on every run, packed later under `state/compact/item-health/` | **yes** |

**The ledgers under `state/` are the pipeline's durable memory.** The TypeScript
planner reads bounded history before selecting and files its selection; Assemble
accounts for the worker payloads it received. The
private state tree is not served to a reader
([../architecture/sources/freshness.md](../architecture/sources/freshness.md),
[../architecture/sources/health.md](../architecture/sources/health.md),
[../architecture/sources/item-health.md](../architecture/sources/item-health.md)).

**The digest does not publish article bodies.** The private selection member
and worker artifacts carry the text the model reads. The reader gets the link,
the title and our own summary.

## Turning state cleanup on

Each cleanup pass is a gardener task, and its declaration under
`config/gardener/` says with `dry_run` whether it deletes. **A task with
`dry_run: true` names everything a live pass would take, in its log, and takes
none of it.** Check that list before a task goes live: the `history` job of
`.github/workflows/idhazh-gardener.yml` force-pushes `main` on a schedule
([../../CLAUDE.md](../../CLAUDE.md) section 7), so a file a task deletes wrongly
stops being recoverable once that prune passes over the range. `git revert` is
not a recovery path here. The gardener workflow wakes its tasks every day. To run one
by hand in a checkout
([setup](../architecture/publishing/idhazh-gardener.md#local-runs)), use
`bun run services/gardener/src/run-gardener-task.ts NAME --run-id RUN_ID
--attempt N --git-sha SHA`. It commits and pushes nothing, but a live task still
deletes what it takes: files in that checkout, or items on GitHub for a
collection task.

Turning one task's deletion on is a change of its own to that task's
declaration, and this is the order:

1. Wait for a scheduled pass whose output would name at least one file. For
 `telemetry-aggregate`, the one task with a fourteen-month window, **the first
 such day is 2027-10-01**, when `2026-08` falls below its window. It takes no
 file, so its dry run names the summary files it would write, in
 `data.written`. A switch proves nothing while the list is empty.
2. Read that run's log: `gh run view <runId> --repo <account/repo> --job <jobId>
 --log`. Each task logs one `gardener_task_finished` event, one line of JSON
 ([the gardener page](../architecture/publishing/idhazh-gardener.md#what-a-shard-logs)):
 `data.outcome` says `dry-run`, and `data.taken` lists what a live pass would
 take: file paths, or item ids for a collection task.
3. Check the list against the task's current owned trees. The telemetry
 aggregate owns no public tree and never deletes native source rows; its old
 public-copy deletion is retired. An unexpected path means the switch waits.
 The item-health, feed-health and eval rows are not on that list: their
 compactions delete those files, and a compaction's own list is read as
 [the compaction page](../architecture/publishing/ledger-compaction.md#what-a-dry-run-does-and-what-the-record-says)
 says.
4. `compact-summary-quality-evals` keeps every month: its `monthly_window` is
 `forever`, so no month of eval rows is deleted on its own. Its rows go only
 with their year, which expires 36 calendar months after it ends
 ([../architecture/publishing/ledger-compaction.md](../architecture/publishing/ledger-compaction.md#yearly-expiry)).
5. Only then set that task's `dry_run` to `false` in its own declaration. Name
 the decision and its reason in plain words in that commit's message, and in the
 same change correct every doc sentence the switch makes false.

**The console ledgers' packing tasks pack live.** `compact-item-health`,
`compact-host-fingerprint` and `compact-summary-quality-evals` all have
`dry_run: false`, so the packed files the console reads stay current.

**Each task is switched on by itself, and the picture cleanup is a task of its
own.** `visual-prune` files a row under `state/raw/visual-prunes/` saying what it
found on every pass, and it is live (`dry_run: false`).
Its 390-day window is the thirteen months `retention.image_months` states to
readers, so each pass names a cutoff - and nothing published is old enough yet to
sit behind it
([../architecture/publishing/retention.md](../architecture/publishing/retention.md#the-cleanup-says-what-it-did-not-clear)).

What each ledger keeps, and why, is on the doc that owns it:
[../architecture/sources/health.md](../architecture/sources/health.md) for feed
health, [../architecture/sources/item-health.md](../architecture/sources/item-health.md)
for the item census, [../concepts/evaluation.md](../concepts/evaluation.md) for
the eval ledger, and
[../architecture/publishing/layout.md](../architecture/publishing/layout.md) for
the whole committed tree.

## Reading a run that went wrong

`idhazh telemetry` is the read side of a finished run. Every subcommand is
bounded by the days it is handed - four of them read one date, and `prune` works
over the range it is given - so none of them gets slower as the archive grows:

```
python -m idhazh telemetry show   --date 2026-09-15  # which instrument files that day has
python -m idhazh telemetry census --date 2026-09-15  # how that day's items ended
python -m idhazh telemetry item ai-01 --date 2026-09-15
```

`show` lists a door ledger's raw files for the date, the packed day or month
file once a compaction has taken it, and the files a day folder outside the
door holds for that day - a trace, a run's block of the day, the day record.

`census` is the fastest way in: it counts the day's items by stage, outcome and
failure code, which is the same answer as filtering the census shard by hand.

`item` requires the exact item id and a UTC date. It prints settled health and
each retained trace tree, grouped by run, attempt, job and shard. Missing or
expired traces leave health visible with a reason. It reads only the requested
day and never adds the two passes of an item together. The
[telemetry page](../concepts/telemetry.md#the-committed-traces-briefly) owns
retention and legacy-identity behavior.

Every planned item has a census row in the item-health ledger. Read it directly
when you need a column `census` does not fold, because that ledger is committed
and keeps the denominator next to the failure count:

1. Read the day through `ledger.load_days`, which settles a re-run's rows for you.
2. Filter by `run_id`.
3. Read `stage`, `outcome`, `code`, `http_status`, `source_words`,
 `summary_words`, `fetch_ms`, `extract_ms` and `summarize_ms`.
4. Treat `detail` as a bug report for the classifier. It appears only when
 `code = unknown`, and it means the enum needs a better member.

Use the gitignored payloads under `backend/var/run/<date>/items/` only for the
next layer of evidence while the local run still exists:

- `.article.json` is the prepared article the shard worked on. A page that could
  not be fetched or extracted never reaches a shard; the
  [planner's ledgers](../reference/feed-planner-ledgers.md) record it.
- `.summary.json` explains summarizer failures.
- The digest says whether the run was partial, but not why. The census says why.

Logs go to stderr and nowhere else. There is no log service and no runtime call
home ([../../CLAUDE.md](../../CLAUDE.md) section 1b). A log is evidence; the
census row is the record.

When the day itself is fine but its console projections are not - a projection
added after that day published, or a shard lost to a race - write them again
from the day already on disk:

```
python -m idhazh telemetry publish --date 2026-09-15
```

That walks the same route `assemble` walks, in the same order, reading the day's
own `digest.json` and `run.json` rather than the run payloads under
`backend/var/`, which a local run does not keep. It refuses a date that tree has
never published, because there would be nothing to publish the instrument for.

When a run wrote instrument rows nobody wants kept, delete them by naming the
ledger and the two days. Both ends are named, so this is three days:

```
python -m idhazh telemetry prune --target feed-health --since 2026-09-13 --until 2026-09-15
```

It prints every file a live run would remove and removes nothing until you add
`--no-dry-run`. A ledger on the ledger door, as feed health is, also needs
`--run-id` and `--commit` for that live pass, because each file it rewrites
names the run and the commit that wrote it. `--target` takes the name of a ledger and never a path, and
`published` and `seen` are refused by name; each ledger's compaction declaration
says why in its `prune_refusal`. Which ledgers it accepts and what
makes it safe to stop half way is
[../architecture/publishing/retention.md](../architecture/publishing/retention.md#a-named-prune-one-ledger-one-range-of-days).

A ledger the door files, such as `item-health`, is a target too. The command
takes those days' rows out of every raw, daily, monthly and yearly file that
holds them, and a live pass also needs `--run-id` and `--commit`, which each
rebuilt file names as its writer. `summary-quality-evals` is refused by its own
declaration, which leaves removing old eval rows to yearly expiry. The steps are in
[prune-a-collection.md](prune-a-collection.md#a-ledger-the-door-files).

## When fewer articles are selected

Selection can finish below its limit. No per-section feed floor applies and
workers do not fetch replacements. Use
[feed health](../architecture/sources/health.md) and
[feed rest and retirement](../architecture/sources/feed-availability.md) to tell
a refused or resting feed from a short selection. The
[publication checks](../architecture/publishing/committing.md#the-caller-owns-recovery-policy)
still refuse duplicate work and validate publication inputs.

## In CI

`.github/workflows/digest.yml`, displayed as `Content refresh`, declares the
UTC schedule. The planner job loads no weights. It selects the day's articles,
uploads `selected-articles.json` as a workflow artifact and publishes the worker
matrix.
A matrix of worker jobs each downloads that file, restores the weights once and
works the articles assigned to its shard. A run's worker count comes from what
the planner selected unless a manual dispatch names one
([dispatch inputs](../reference/ci-dispatch-inputs.md)). The matrix and its
concurrency cap use that count
([run-limits](../concepts/config/run-limits.md)). Assemble reads the same file
and the workers' items, and runs **even when a worker failed** - a run that
publishes nothing on a bad day is a run whose bad days are invisible. Two canary
jobs run beside the digest and cannot change what it publishes
([every job of a run](../concepts/pipeline-loop.md#one-digest-run-job-by-job)).
Each run appends to the day's payload rather than replacing it, so the day grows
through the day.
The workflow names and triggers are pinned in
[../reference/github-actions.md](../reference/github-actions.md)
([../architecture/publishing/layout.md](../architecture/publishing/layout.md)).

## Run the stages independently

1. Run **Digest Plan** on the default branch. Copy the exact Plan reference
   from its summary.
2. Run **Digest Work** on the default branch with that reference. Copy the Work
   index reference from its summary. A failed shard can leave usable output
   if the index was sealed.
3. Run **Digest assembly recovery** with source `handoff`, both references and
   `check_only` selected. Inspect `recovery-evidence` for the checked writes and
   result. To publish, submit both original references with `check_only`
   cleared; the new execution validates current `main` again.

None of these workflows starts the next one. If an artifact has expired, use
a new Plan and Work pair rather than substituting a selection from the same
day. See the [workflow reference](../reference/github-actions.md#independent-digest-executions).

## See also

- [troubleshoot-one-url.md](troubleshoot-one-url.md) - inspect CI records for an item already processed.
- [../reference/github-actions.md#pipeline-tests](../reference/github-actions.md#pipeline-tests) - exercising production stages in CI.
- [../concepts/pipeline-loop.md](../concepts/pipeline-loop.md) - what each stage owns.
- [../concepts/config.md](../concepts/config.md) - the knobs these stages read.
- [../architecture/sources/freshness.md](../architecture/sources/freshness.md) - the cadence, the age gate, what stops a repeat, and item ids.
- [../architecture/sources/health.md](../architecture/sources/health.md) - the saved feed record and the source-health view folded from it.
- [../architecture/sources/item-health.md](../architecture/sources/item-health.md) - the item census used to read failed runs.
- [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md) - what fetch and extract refuse to do.
- [../concepts/evaluation.md](../concepts/evaluation.md) - what the scores mean.
- [../reference/github-actions.md](../reference/github-actions.md) - workflow names and exact triggers.
