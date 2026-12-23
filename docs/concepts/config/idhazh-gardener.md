# The gardener's knobs and declarations

**Last Updated**: 2026-12-22

What the gardener may delete and rewrite, and how each of its tasks is declared.
Two inputs, both under `config/`: the gardener's own knobs in
`config/gardener/config/idhazh_gardener.json`, and one declaration per task in
`config/gardener/<task>.json`. How the gardener runs is
[../../architecture/publishing/idhazh-gardener.md](../../architecture/publishing/idhazh-gardener.md);
what a knob is at all is [../config.md](../config.md).

`GardenerConfigSchema` and `TaskPolicySchema`
(`packages/common-contracts/src/schemas/gardener-config.schema.ts` and
`gardener-task.schema.ts`) declare both inputs in TypeScript and admit what the
tables below say; [Gardener contracts](../../architecture/contracts/schemas.md#gardener-contracts)
says how they are held to the Python models until those are deleted.

## `config/gardener/config/idhazh_gardener.json`

| Knob | Committed | What it decides |
| --- | --- | --- |
| `version` | `2026-12-22` | The UTC day this file's shape last changed |
| `attempts` | `6` | How many times one shard may try to push. If every try fails and main did not move, main refused the push, and the shard exits 3. If main moved, other writers are landing, and the shard warns and exits 0 |
| `shards` | `5` | The most shards a wake splits into. Fewer run when there are fewer tasks |
| `task_names` | Named list in the file | The declarations to read under `config/gardener/`. Empty means no tasks. Missing named files and repeated names are refused. |
| `max_downloaded_mb` | `128` | The most file content one shard may download for its tasks, in megabytes of 1024 x 1024 bytes. A shard checks out only its code and config, so this is the day and month folders its tasks read. A compaction takes only periods that fit what is left of it and stops at `ceiling` at the first that does not, or ends `failed` with fault `manual-action` when a period is larger than the whole budget. A shard that downloads more anyway runs its tasks, lands its record and exits 1, because a task downloaded without choosing by the budget. The number is an estimate. Reset it from what the wakes that did not stop at it downloaded, because one that stopped at it records the budget rather than what it needed ([why 128](../../architecture/publishing/idhazh-gardener.md#what-a-shard-downloads)) |
| `max_shard_minutes` | `12` | The most minutes one shard may spend running its tasks, counted from when it starts them. A task that reads the time left stops at the next period that does not fit and lands what it did, so a shard is not killed by its own work. A whole number, 1 or more; left out, it is 12. The number is a provisional estimate, not a measurement: the `run-tasks` job ends at 20 minutes (`timeout-minutes` in `.github/workflows/idhazh-gardener.yml`), and 12 leaves an unmeasured 8 for checkout, install and landing. The first measurement on `ubuntu-latest` replaces it. The Python Gardener does not read it: the job's own timeout is its only limit. The shard library hands every task how much of it is left as `time_left_ms()`, and no task reads that yet. The shard route runs the library under it and refuses a config whose number is not below the shard owner's wait, `shard_timeout_ms` in `config/gardener-service.json` (18 minutes), as the Gardener config with the closed word `shard-budget-past-owner-timeout`, so the owner never stops a shard that still has time. That wait sits under the job's 20 minutes, which no code can read, so the three numbers are kept in order by review: `max_shard_minutes` below `shard_timeout_ms` below `timeout-minutes` |
| `github_request_timeout_seconds` | `30` | The seconds one request to GitHub may take before it is ended and read as GitHub not answering, for the two collection tasks and for the shard's lookup of the size of a file it never downloaded. A whole number, 1 or more; left out, it is 30, the number the Python collection driver has always used. That driver does not read the knob: it ends a request at a constant of the same value, a binding test holds the two equal, and the driver goes with the Python runner. The native shard route reads it and hands it to the GitHub transport it builds for each run's tasks and to the lookup of a tree's file sizes |
| `first_ledger_year` | `"2026"` | The UTC year, as `YYYY`, from which a compaction looks for year and month files when one of a ledger's indexes is absent and is rebuilt from the files in the year folders it names ([ledger-compaction.md](../../architecture/publishing/ledger-compaction.md#the-three-indexes-and-a-file-that-is-missing)). No folder from before it is named, because no ledger holds a row from before it: the repository was created on 2026-08-20. Required, with no default, so the loader refuses a file that leaves it out |

**`attempts` must be above `shards`.** Every shard of a wake pushes to one
branch at once, so the last one to land has lost a race to every other shard
first. `attempts - shards` is how many outside or failed pushes one wave can
absorb, and at `attempts == shards` that is none. The loader refuses the pair
naming both values.

## One declaration a task

A task is named by its file: `config/gardener/traces.json` declares the task
`traces`. `task_names` in `config/gardener/config/idhazh_gardener.json` names the files to read.
There is no `name` key inside a declaration. Both plan writers open the same
named list, so adding an unrelated file cannot change a wake's plan.

Every declaration carries these keys, whatever its kind:

| Key | Type | What it says |
| --- | --- | --- |
| `lifecycle_status` | `active`, `paused` or `retired`, no default | `active` runs at every wake. `paused` does not run and keeps its claim. `retired` never runs again, and its declaration stays as the record of how far back its tree reached |
| `kind` | `retention`, `collection`, `compaction` or `history` | Which member reads the rest of the file, and which module may serve it |
| `window` | `{unit: days, value}`, `{unit: months, value}` or `{unit: forever}` | How far back the task keeps what it owns. `value` is at least 1, so no window includes today, and `forever` carries no value |
| `lookback` | a count, optional | Extra earlier periods a scheduled pass checks beyond the period that just expired. Defaults to 7 days or 2 months; the pass reports only the periods it names. A compaction has no scheduled window, so for it this is only how many months before the month of its newest due day a first pass looks back for its oldest raw day; raw days older than that stay raw ([ledger-compaction.md](../../architecture/publishing/ledger-compaction.md#a-day)) |
| `dry_run` | `bool`, no default | True reports what a live pass would take and takes nothing |
| `max_deletes_per_run` | a count, or `null` | The most one pass deletes. `null` is no ceiling and `0` is a survey. A collection pruned through GitHub's API spends a request a delete, so `null` there can use up the token's hourly allowance on one backlog |
| `owns` | a list of folders, no default | The repository-relative folders the task may delete or write under, never a file. No key owns whatever no other task claims, and a declaration that spells one is refused as an unknown key |
| `reads` | a list of folders, default `[]` | Folders the task reads and does not own. Their file names are listed for it from the commit, whichever shard it lands in, and it may fetch and open their files; it never writes or deletes there. A task that asks about a folder it neither owns nor reads is refused rather than answered empty. A folder it owns, or one inside or around one, is refused here |
| `appends_to` | a list of ledger names, default `[]` | The ledgers a task files a report of its own into, through the ledger door: one new raw file under the wake's day, on a dry run too, because a report is what a dry run is for. Appending is not owning: the door mints each file's name, so it can overwrite nothing, and the runner refuses a report anywhere else before anything is staged |

Each kind adds its own keys, and a key on the wrong kind is refused by name:

| Kind | Its own keys |
| --- | --- |
| `retention` | `series`, one window per series, for one task alone: `telemetry-aggregate` keeps native `full-grain` and `aggregate`. A `fold` block is refused by name: the closed-day fold it switched on is gone, because no ledger files a writer's CSV file into a day folder now |
| `collection` | `collection` (required): `workflow-artifacts` or `workflow-runs`, the GitHub collection it deletes from, and the file is named for it. Its `window` is whole days and nothing else, because a pass counts a member's age in days. `mark_lookback_days`, default 7, at least 1: how many UTC days of the gardener's record, today included, a pass reads to find the day its last pass handled through. With no row in reach it starts with no mark, which is correct and only slower ([how the mark is used](../../architecture/publishing/idhazh-gardener.md#the-collection-tasks)) |
| `compaction` | `ledger` and the keys in [the table below](#the-keys-of-a-compaction). Packing keys are required; the two yearly expiry keys have compatibility defaults. Its `window` is always `{unit: forever}` and its `max_deletes_per_run` always `null`: the periods are how far back it keeps, and `max_periods_per_run` is its budget, spent separately on days, months, years, old months dropped and indexed years expired |
| `history` | `every_days`, how many whole days apart two rewrites may run; `push_attempts`, how many pushes one run makes in all, at least 1; `push_retry_delay_seconds`, how long a run waits after a refused push before it squashes again, at least 0. None of the three has a default. Its `window` is whole days and nothing else, because the squash cuts history at 00:00 UTC on the day that many days back |

## The retention declarations that ship

Each deletes what it owns past its window when its own `dry_run` is false.
`traces` and `visual-prune` are live; the other retention declarations remain
dry runs. The windows were keys in `config/idhazh.json` until 2026-09-28 and
moved here with no value changed, because each task is the only thing that
reads its number.
Why each tree gets the age it has is
[retention-ages.md](retention-ages.md#every-tree-names-its-own-cleanup-age).

| Task | Owns | Window | Why that window |
| --- | --- | --- | --- |
| `telemetry-aggregate` | no owned tree; appends `item-health-summary` | 14 months: `full-grain` 14 months, `aggregate` forever | a 366-day console read can open 14 month files; summaries are written from the native item-health ledger through the ledger door. It `reads` `state/raw/item-health`, `state/compact/item-health` and `state/raw/item-health-summary`, so it finds due and already summarised months whichever shard it lands in. It does not delete native rows or public copies |
| `compact-item-health-summary` | `state/raw/item-health-summary`, `state/compact/item-health-summary` | 36 calendar months after year-end | the summary follows the same reviewed yearly policy as the other ledgers |
| `traces` | `state/traces` | 7 days, at most 500 files a pass | an item inspection reads recent trace detail; item health keeps its stage measurements |
| `trials` | the configured `state/raw/traces/pipeline-tests/<case>` folders only | 90 days, report only | these JSONL spans are not Parquet ledgers; the trial compactions own the Parquet separately |
| `digest-fragments` | `state/digest-fragments` | 390 days | 30 days times `retention.image_months`, the window the archive page states; past it a run's block of a day is a second copy nothing reads |
| `visual-prune` | `frontend/public/digest` | 390 days, at most 200 files a pass | the same stated window. It deletes rendered charts only, and files a report of every pass into `visual-prunes` |

The trace task checks the newly expired UTC day and the preceding 90 days,
oldest first. This fixed window catches delayed writes and missed wakes without
scanning all trace history. The deletion ceiling spreads large backlogs across
daily runs. It does not change item-health compaction or the history squash.

## The compaction declarations that ship

All registered production and pipeline-test Parquet ledgers pack live. They keep day files until 45 whole days
after their month ends, then month files until 93 whole days after their year
ends. Indexed year files expire 36 calendar months after that UTC year ends.
For example, 2026 expires on 2030-01-01 at 00:00 UTC. Each declaration has
`dry_run: false`, `monthly_window: {unit: forever}`, `yearly_keep_months: 36`
and `yearly_prune_enable: true`. The monthly forever window preserves rows
until yearly packing; it does not mean years survive forever.

Each declaration owns `state/raw/<folder>` and `state/compact/<folder>`, where
`<folder>` is its ledger's door folder: the ledger's name, or the family's
folder and then that name for a ledger filed inside its family's folder, such as
`content-similarity-judge/pair-verdicts` for the judge's pair verdicts,
`content-similarity-judge/threshold-history` for the history of its two thresholds and
`content-similarity-judge/holdout-pairs` for the hand marks. Each is called
`compact-<folder>` with `/` written `-`.
The raw-day packing wait remains one whole day for every ledger.

The `compact-trial-*` declarations own separate trial roots: `item-health`,
`summary-quality-evals` and `visual-design-attempts` per configured case,
and shared `host-fingerprint` under `pipeline-tests`. Add or update a trial
declaration when a test case begins writing a Parquet ledger. These roots use
the same packing and expiry settings as production. The production declaration
still governs production retention and manual prune refusals.

Only shards that run one of the five planner declarations
install Bun 1.3.13 and the existing common-contracts and ledger-writer packages.
That adds two locked package installs to those shards and lets TypeScript own
planner row validation and compaction without a Python schema or codec copy.

`item-health-summary` has a declaration but no generated rows yet.
`telemetry-aggregate` remains `dry_run: true`; it produces summaries only for
months older than its 14-month full-grain window. The repository began in 2026,
so no month has reached that age. Its `aggregate: forever` setting describes
its output, not a reader that requires every summary year to survive. The
summary ledger's own compaction governs its yearly expiry.

The console reads packed files, so live packing still makes a finished day
available within about 48 hours while daily wakes succeed. Published-address
deduplication reads 730 days, or two years. Older evaluation and publication
history may be deleted by the reviewed yearly policy.
The [compaction page](../../architecture/publishing/ledger-compaction.md#yearly-expiry)
owns expiry, restart progress and missing-index handling.
This configuration change deletes no live data. The earliest possible expiry
for the repository's 2026 yearly files is 2030-01-01 at 00:00 UTC.

### The keys of a compaction

Each declaration writes every setting. The loader names a missing packing
key. The two yearly expiry keys have compatibility defaults for older
declarations: no finite expiry and pruning disabled.

| # | Key | What it sets |
| --- | --- | --- |
| 1 | `dry_run` | Whether a pass changes any file. `true` reports every path a live pass would write and delete, and changes nothing |
| 2 | `month_deletes_dry_run` | Whether a live pass only reports what `monthly_window` would delete. `true` keeps every month file past the window and every raw day in a month past it. A raw day in a closed month past the keep line stays where it is; the other packing steps still run. The pass's record counts the files a live pass would drop at that wake in `selected` and not in `deleted`. `false` lets the window delete them |
| 3 | `daily_keep_days` | How many days after a UTC month ends it is absorbed into its month file. At least 31 |
| 4 | `monthly_window` | How long a month file survives once its month is absorbed: `{unit: months, value}`, `{unit: days, value}` or `{unit: forever}` |
| 5 | `monthly_keep_days` | How many whole days after a UTC year ends its month files are packed into one year file. `null` packs no year. Set, it needs a `monthly_window` of forever and at least `daily_keep_days` plus 32 |
| 6 | `max_periods_per_run` | The most days, and separately the most months and the most years, one pass packs; separately the most months past `monthly_window` it drops and the most indexed years it expires, oldest first |
| 7 | `max_raw_files_per_period` | The most raw files one period is built from in one pass. A day holding more packs its oldest that many, and the rest wait in its folder for the next wake |
| 8 | `compact_after_days` | How many whole days after a UTC day ends before it may be packed, counted from 00:00 UTC on the day after it |
| 9 | `prune_refusal` | Whether `idhazh telemetry prune` may take a range of days out of the ledger. `null` lets it; a sentence refuses the ledger, and the command prints that sentence as the reason. This protects manual deletion, not the configured yearly expiry ([how the prune reads it](../../how-to/prune-a-collection.md)) |
| 10 | `yearly_keep_months` | Calendar months after the UTC year-end instant before an indexed year expires. At least 1; `null` keeps years forever. A finite value requires `monthly_keep_days`. Older declarations default to `null` |
| 11 | `yearly_prune_enable` | `true` deletes due indexed years; `false` keeps them. Requires finite `yearly_keep_months` when enabled. Older declarations default to `false`. The whole task's `dry_run` still prevents every change |
| 12 | `state_roots` | Unique, safe repository-relative roots, default `["state"]`. A trial declaration names only trial roots; its ownership is exactly its ledger's raw and compact folders under each root |

**Two switches, because packing loses no row and the monthly window does.** A
pass packs a raw day into a day file, a month of day files into a month file
and a year of month files into a year file, and deletes only files whose rows it
has just written into the coarser one. The monthly window deletes rows. So
`dry_run` decides whether a pass changes anything, and `month_deletes_dry_run`
whether the window's deletions are among the changes: a ledger can pack live
while its window only reports, and a person turns the window live after reading
what it would take. With `dry_run` `true` a pass changes nothing either way.

## The collection declarations that ship

Each deletes members of one collection GitHub keeps for this repository - never
a file in it - past its window, and each ships `dry_run: true`. Each owns no
folder, so `owns` is `[]`. The ages and ceilings were `prune.collections` in
`config/idhazh.json` until 2026-09-28 and moved here with no value changed; a
`prune` block left there is now refused by name, pointing here. How a pass runs
is
[../../architecture/publishing/idhazh-gardener.md](../../architecture/publishing/idhazh-gardener.md#the-collection-tasks).

| Task | Collection | Window | At most, a pass |
| --- | --- | --- | --- |
| `workflow-artifacts` | the files workflow runs upload. 612 of them held 1,063 MB on 2026-09-17 | 30 days | 50 |
| `workflow-runs` | the runs themselves, each with its logs. 3,551 of them on 2026-09-17 | 90 days | 50 |

**The ceiling is also a request budget.** A pass spends one request to list
each page of 100 members and one request a delete, and the token Actions hands
a run has an hourly allowance, so the ceiling bounds what one wake spends of it.

**Both collection tasks read their own record.** Each names `state/raw/gardener`
and `state/compact/gardener`, which `compact-gardener` owns, under `reads`, and
`mark_lookback_days: 7`, so it finds the day its last pass handled through and
asks GitHub only for what was created after it: `workflow-runs` searches the
days after it, and `workflow-artifacts` reads its pages from the oldest end.

## The history declaration: `corpus-squash`

`config/gardener/corpus-squash.json` is the corpus squash, which the `history`
job of `.github/workflows/idhazh-gardener.yml` runs on its own and never in the
matrix.

| Key | Committed | What it decides |
| --- | --- | --- |
| `window` | `{unit: days, value: 7}` | How many days of history a squash keeps |
| `every_days` | `30` | How many whole days apart two squashes may run |
| `push_attempts` | `3` | How many pushes one run makes in all. Only a moved `main` triggers a retry. If it moves on every try, no checkpoint lands and the squash is due again at the next daily wake |
| `push_retry_delay_seconds` | `60` | How long to wait before fetching the moved tip of `main` and squashing again |
| `owns` | `["corpus"]` | Permission ceiling; the task writes only `corpus-squash.meta.json` in the configured article collection |
| `dry_run` | `false` | Runs the squash when due rather than only reporting what it would do |

History cadence and retention belong only to this declaration. The UTC
`last_run` is read from the separately versioned `CorpusSquashCheckpoint`,
never the article snapshot.

Use the history job's step timings from a due run with one push to budget its
30-minute timeout. Count checkout and setup once, a full squash per allowed
push, and the configured delay before each retry. The pushes and delays must also
fit in the rewrite owner's `history_rewrite_timeout_ms`
([Gardener API](../../reference/gardener-api.md#the-history-rewrite-owner)). If the
retries do not fit, reduce `push_attempts` (less tolerance for concurrent pushes)
or review the job's `timeout-minutes`. After a timeout, check the committed
checkpoint to see whether the cleanup landed.

**Every other switch ships `dry_run: true`**, and a contract test holds the
committed tree to that. It finds every `dry_run` a declaration carries, a
fold's as well as the task's own; every compaction's `month_deletes_dry_run`,
which is live only while its task's own `dry_run` is `false` too; and every
`yearly_prune_enable`, which is live only when it is `true` and its task's own
`dry_run` is `false`. It names the live switches as exceptions: `corpus-squash`'s
`dry_run`; `dry_run` for the two live retention tasks above; the live `dry_run`
and `yearly_prune_enable` switches in the compaction declarations; and the
`month_deletes_dry_run` of `compact-feed-retirements`, `compact-gardener`,
`compact-host-fingerprint`, `compact-item-health`, `compact-summary-quality-evals` and
`compact-visual-prunes`, whose forever monthly windows drop no month. A task
earns its first deletion from a person reading its records, so turning one live
is an edit to that list, never a side effect of the change that added the task.

## What the loader refuses

The declarations are validated as one set, never one at a time. Each refusal
names the file an operator edits and the rule it broke, by the id in the last
column ([how a refusal names its rule](#how-a-refusal-names-its-rule)).

| Refused | Why | Id |
| --- | --- | --- |
| A file whose name is not lower-case words joined by hyphens | The name is the task | `invalid_format@task_names` |
| Two tasks that own one folder, or a folder inside the other's, whatever their status | Both would delete in it. A retired task keeps its claim | `folder-owned-twice` |
| An owned entry that is a file | A shard lists the files under each folder a task owns, so a file would list nothing | `owns-a-file` |
| The declaration that governs `seen`, `counterfactual-scores`, `published` or `holdout-pairs` keeping less than the days `collect.seen_window_days`, `lens_weights.window_days`, `collect.published_window_days` or `similarity.holdout_reach_days` reads back: its retention task while the ledger is on CSV, its compaction once it moves | A reader still opens those days. `collect.published_window_days` and `similarity.holdout_reach_days` are 730, or two years. A negative value reads every day and is refused under enabled finite pruning. A ledger no declaration governs is deleted by nothing, so it meets every floor | `window-under-reader-days` |
| A check that needs a ledger `config/ledgers.json` does not register | Its folder is unknown, so no rule about it can be held | `ledger-not-registered` |
| `telemetry-aggregate` with no series, a series that is not one of its trees, or one of its trees with no series | A tree with no window is a tree nothing bounds | `series-not-the-tasks-trees` |
| A task's `window` that differs from its `full-grain` series, or a ceiling on a task that keeps series | One number is spelled once; a ceiling could stop a month's summary part way through | `window-not-full-grain`, `ceiling-with-series` |
| An `aggregate` series that does not keep longer than the `full-grain` series beside it | A month would be deleted before it was ever summarised | `summary-not-longer` |
| An unknown series, including the retired `public-copy` series | No task owns that series | `series-not-the-tasks-trees` |
| The compaction that governs `feed-health` or a `full-grain` series keeping fewer month files than the widest console read selects | A panel blanks for a month that ran | `window-under-console-read` |
| `digest-fragments` or `visual-prune` keeping anything but 30 days times `retention.image_months`, or anything but forever when that is `-1` | The archive page states that window to a reader | `picture-window-not-stated` |
| `series` on any other task | One task keeps several series | `series-on-another-task` |
| A compaction not called `compact-<folder>`, or `compact-trial-<folder>` for trial roots, where `<folder>` is its ledger's door folder with each `/` written `-` | One compaction a ledger folder, found by name, and separate names keep trial retention from governing production | `compaction-misnamed` |
| A production compaction whose `state_roots` is not `["state"]` | A compaction of trial roots is named for them | `state-roots-not-state` |
| A trial compaction whose roots are not trial roots, or whose ownership differs from the ledger's raw and compact folders under those roots | The declaration cannot pack or delete another ledger's paths | `trial-roots-not-trial`, `trial-owns-not-its-folders` |
| A trial compaction reaching back less far than the `trials` task's window, or a set with a trial compaction and no `trials` retention task | A trial's rows are kept as long as its files | `trial-reach-under-trials-window` |
| Duplicate or unsafe `state_roots` | A root is explicit and relative, not a traversal or a second spelling of one input | `custom@state_roots`, `invalid_format@state_roots` |
| A compaction that leaves out any key in [the table above](#the-keys-of-a-compaction) | Nothing fills a setting in from code, so a missing one is named rather than guessed | `invalid_type@<key>` |
| A key that a declaration's kind does not have, such as a misspelt or renamed key | Nothing would read it. The loader names it, so a person sees which line to change | `unrecognized_keys@` |
| A collection task not called `<collection>.json`, or whose `window` is not whole days | One task a collection, found by name; a pass counts a member's age in days | `collection-misnamed`, `invalid_value@window.unit` |
| A compaction whose `window` is not `{unit: forever}`, or whose `max_deletes_per_run` is not `null` | Its two periods are how far back it keeps and `max_periods_per_run` is its budget. A second window would be a number nothing reads, and a ceiling could stop a month half absorbed | `invalid_value@window.unit`, `invalid_type@max_deletes_per_run` |
| `daily_keep_days` below 31 | GitHub lets a failed run be re-run for 30 days, into the day it first wrote, so a month absorbed sooner could still be reached by one | `too_small@daily_keep_days` |
| `monthly_keep_days` set beside a `monthly_window` that is not forever | The window would delete a month file before its year is packed, and the year file would miss that month's rows | `custom@monthly_window` |
| `monthly_keep_days` below `daily_keep_days` plus 32 | A year is packed only once its next January is absorbed, one wake after that January's `daily_keep_days` have passed, so a smaller value changes nothing | `custom@monthly_keep_days` |
| A ledger consented for the Data explorer in `config/ledgers.json` whose compaction keeps its months forever and packs no year | A reader's first request would grow with the archive. Packing years bounds it: the month files last only until their year is packed, and the yearly index grows by one entry a year | `explorer-months-unbounded` |
| A published ledger whose periods reach back less than the widest `console.window_presets` | The widest span the console offers would have days no file holds | `explorer-reach-under-widest-preset` |
| A compaction reaching back less far than a series that still summarises its ledger's months | The two periods are the ledger's retention now, and a month they delete before the series is done with it is a month the summary never holds | `reach-under-a-series` |

**How a refusal names its rule.** A refused file is named by its committed path and
one closed rule, and the rule is never the contract's own sentence, because a
sentence can quote a committed folder
([the grammar](../../reference/gardener-api.md#what-a-refused-config-names)). A file
that cannot be read as JSON is `missing`, `unreadable` or `not-json`. A file a
contract refuses is `<issue code>@<keys>`. A rule a reader checks by hand, which no
contract names, is one word of a closed list, one word for a rule. The plan reads the
config and each declaration it names through the TypeScript contracts, and the
contracts' own tests pin the code and keys of each rule they wrote, so these are the
ids a person sees for them:

| Id | File | What it refuses |
| --- | --- | --- |
| `custom@task_names` | the config | A task named twice |
| `custom@attempts` | the config | `attempts` at or below `shards` |
| `custom@reads` | a declaration | A folder in `reads` that is, holds or sits inside one in `owns` |
| `custom@state_roots` | a compaction | A state root named twice |
| `custom@monthly_window` | a compaction | `monthly_keep_days` beside a `monthly_window` that is not forever |
| `custom@monthly_keep_days` | a compaction | `monthly_keep_days` below `daily_keep_days` plus 32 |
| `custom@yearly_keep_months` | a compaction | A finite `yearly_keep_months` with no `monthly_keep_days` |
| `custom@yearly_prune_enable` | a compaction | `yearly_prune_enable` with no finite `yearly_keep_months` |

Every other contract rule is the validator's own code at the key it failed on:
`unrecognized_keys@` for a key the file's kind does not have, `invalid_union@kind`
for a kind nobody declared, `too_small@window.value` for a window below 1,
`invalid_type@first_ledger_year` for a year written as a number. The rules that
hold the declarations as a set, such as two tasks owning one folder, name one
word of the closed list each, in the last column of the table above.

**The history job reads three files by hand.** The due check reads three keys of
`config/gardener/corpus-squash.json` without the history contract, because a stamp it
cannot read must stop it. A fault in the shape of the file, or in either day count,
is a word of the closed list. The status is the one key it checks with the contract's
own check, so its id is the contract's, `invalid_value@lifecycle_status`. It then
reads one key, `dataset_root`, of `config/corpus-harvester/harvest-corpus.json`, and
the `last_run` of the checkpoint in the folder that key names,
`corpus/<slug>/corpus-squash.meta.json`. A fault in either is refused the same way,
naming that file, and a checkpoint that is not there, or is a folder, is `missing`.

| Word | What it refuses |
| --- | --- |
| `not-an-object` | JSON that is not an object |
| `not-a-whole-day-count` | An `every_days` or a `window.value` that is not a whole number, 1 or more. The two keys share one word because the rule is one |
| `window-not-days` | A `window` that is not `{unit: days, value}` |
| `window-before-first-day` | A `window.value` so large that the cut falls before 0001-01-01, the first day the program can spell |
| `ledger-registry-breaks-contract` | A `config/ledgers.json` the registry's own parser refuses, whatever its fault: the parser is not a schema and names no key, so one word covers them all |
| `ledger-not-raw-and-compact` | A `config/ledgers.json` that does not hold the ledger a report is filed into as a raw-and-compact ledger, whether it names no such ledger or gives it another grain. The fix is the same for both, so they share one word |
| `shard-budget-past-owner-timeout` | A `max_shard_minutes` in the Gardener config that is not below `shard_timeout_ms` in `config/gardener-service.json`, the wait of the shard owner, so the owner would stop a shard that still has time. The shard route reads both files and refuses it before the first task runs, naming the config |
| `dataset-root-not-a-corpus-folder` | A `dataset_root` in the harvester's settings that is not one lowercase folder directly under `corpus/`, or none at all |
| `through-a-link` | A corpus checkpoint reached through a link: the `corpus` folder, the dataset folder or the file itself |
| `last-run-missing` | A checkpoint that names no `last_run`. Unlike the contract, the check never reads a missing key as never run |
| `last-run-not-a-day` | A `last_run` that is neither a calendar day spelt `YYYY-MM-DD` nor null |

The commit identity the rewrite reads from `config/data-delivery.json` is checked by
its own schema, so its faults are contract ids: `invalid_format@name` and
`invalid_format@email` for a name or an address that could break out of a commit's
author line, `unrecognized_keys@` for a key it does not have, and `invalid_type@email`
for one it lacks. Neither file's refusal quotes a word of the file.

**The ledger door reads two files.** To file its one report, the `visual-prune` task
reads `config/ledgers.json`, the ledger registry, and the `ledger` keys of
`config/idhazh.json`, the Parquet writer settings, before it deletes anything, and a
file it cannot use stops the pass. A file that is `missing`, `unreadable` or `not-json`
is named by those words. The registry has the last two words of the table above,
because its parser is not a schema and names no key. The writer settings are checked by
a schema, so their faults are contract ids: `invalid_type@ledger` for an app config
with no `ledger` settings, `invalid_value@ledger.format` for a container other than
Parquet, and `invalid_value@ledger.compression_raw` or
`invalid_value@ledger.compression_compact` for a codec the writer does not take.
Neither file's refusal quotes a word of the file.

**The refusals that need the task modules are the runner's**: a declaration no
module serves, a module no declaration uses, and a history task handed to it
rather than to the history job's rewrite. **The deletion of a folder**
is refused by the commit loop, where the deletions are known.

## Design rationale

Maintainer approved this policy on 2026-10-07 for all fourteen
ledgers, including the four report-only tasks that now run live. Older
published deduplication and evaluation history may be lost. A ledger moved onto
the door since takes the same policy with it, because the maintainer directed on
2026-10-05 that a moved ledger takes its retention and upkeep with it:
`MOVED_LEDGER_TASKS` in `backend/tests/contracts/test_gardener_config.py` names
each one. The owning
[compaction rationale](../../architecture/publishing/ledger-compaction.md#design-rationale)
records the safety design. The yearly boolean is a permanent operator choice,
not a second packing implementation.

**Score packing must run for score charts to refresh.** On 2026-10-04,
The maintainer requested a fix for console charts that had stopped updating.
`compact-summary-quality-evals` now packs live because those charts read only
packed files. The forever retention window, 45-day daily retention and 93-day
year packing wait stay unchanged. A contract test checks that every console
record packs finished days; an integration test runs the shipped score task
without overriding its live switch and proves that consecutive wakes preserve
the rows while advancing the files the console reads.

**A month is counted where it is hardest to pass.** A comparison of
days against months cannot be answered once: fourteen months hold between 424
and 428 days depending on where they fall. So a window that deletes is counted at
the fewest days its months can hold, and a window that is needed at the most,
and the answer never depends on the day the build ran. The same unit against the
same unit compares the numbers. The period pair reaches back `daily_keep_days`
plus its `monthly_window` (Fowler and Carmack).

**A floor belongs to a ledger, and is held against whichever declaration
deletes it.** A reader's knob, the widest console read and the published machine
shard each say how far back a ledger must reach. Each is checked against the
declaration that governs the ledger: its compaction once it files under the two
roots, else the retention task that owns its folder. A ledger neither governs is
deleted by nothing, so it meets every floor; refusing it instead would make every
fixture garden carry declarations that test nothing. So moving a ledger changes
no rule here.

**A compaction also reaches as far back as a series that summarises its
ledger's months.** For `item-health` that is the `full-grain` series of
`telemetry-aggregate`, not the `aggregate` series, which covers the summary.
Five cases: a bounded floor against a bounded pair compares; a bounded floor
against a pair kept forever passes; a floor kept forever against a bounded pair is
refused, because a person chose never to delete that ledger; forever against
forever passes; and a ledger no task ever limited has no floor.

**A cleanup age lives in the declaration of the task that deletes by
it.** Eleven keys left `config/idhazh.json` - the ledger ages, the trial window,
the picture cleanup's fuse and the one dry run every pass shared - because each
had one reader and that reader is now a task. The rules that tied them together
moved with them: the summary pairs, the published copy, the machine source and
the console window are checked here when the declarations load, and the four
published ages that stayed in `observability` keep theirs in `config.load`. A
moved key left in the app config is refused by name, pointing at its
declaration, rather than read as a second spelling somebody has to hold in
step. `retention.image_months` stays where it is, because the archive page
states it to a reader, and the loader holds both picture windows to it (Fowler).

**A compaction's month window leaves no gap to refuse.** The loader
used to refuse a `monthly_window` that left less than one whole month after
`daily_keep_days`, because a window counted from a month's end could drop the
month before it was absorbed. The window now counts from the month's absorption -
month M goes when the month `monthly_window` later is absorbed - so a month is
always absorbed before it can go, and the rule went with the gap it guarded
(Fowler and Carmack).

**A compaction has no window and no ceiling of its own.** `window` and
`max_deletes_per_run` are fixed on the type, to forever and null, rather than
left for a declaration to set. A compaction never read either: its two periods
are how far back it keeps, and `max_periods_per_run` is its budget. A value there
would be a second spelling of a number that lives in another key (Fowler).

**Every setting a compaction runs with is written in its declaration.** A
default in code is a number a person reading the file cannot see, so no key of
a compaction has one, and the loader refuses a declaration that leaves a key out
by its name, as `CLAUDE.md` Guardrail #3 asks of a configuration file. Keeping
the defaults and writing only the keys that differ would leave the numbers out
of the file again. The keys every kind shares to say what a task owns and
reads, `owns`, `reads` and `appends_to`, follow the
shared rules above, because none of them is a number a pass runs with.

## See also

- [../../architecture/publishing/idhazh-gardener.md](../../architecture/publishing/idhazh-gardener.md) - how a wake runs.
- [retention-ages.md](retention-ages.md) - where every cleanup age lives, and why each tree keeps what it keeps.
- [../config.md](../config.md) - what makes a value a knob.
