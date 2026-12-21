# The ledger registry

**Last Updated**: 2026-12-21

A ledger is a committed file or folder under `state/` that one run writes so that a later run can read it. A ledger exists in code only when it is registered, and registering it takes two edits. The first is one member of `LedgerName`, the ledger's one name in code. The second is one entry in `config/ledgers.json`, which puts the ledger in a family - one top-level folder under `state/` - and says where its files sit. When the code loads, it checks that the two edits agree, and the build stops if they do not.

This page says what each edit holds, what that check refuses, what a new ledger owes before its first row, how a family is paused or retired, and which module of `backend/idhazh/ledger/` answers which question. What each ledger answers, and why it files at the grain it does, is [state-ledgers.md](state-ledgers.md). The shape of a row is [schemas.md](schemas.md). How a contract payload reaches disk under `state/raw/` and `state/compact/` is [persistence.md](persistence.md).

## One typed name for one ledger

Every ledger here has exactly one name in code: a member of `LedgerName` in `backend/idhazh/contracts/ledger_name.py`. The value is the ledger's own name - its directory - so the directory a writer fills, the directory a reader walks and the word an operator types are one string rather than three. Two members may not share a value: an enum takes a repeat as an alias and says nothing, so the repeat is refused when the module loads.

**The Python name is spelled from the value and the family, and from nothing else.** A ledger that is its own family is its value in upper snake case: `feed-health` is `FEED_HEALTH`. A ledger inside a family puts the family first: `pair-verdicts` under `content-similarity-judge` is `CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS`. The registry refuses a member that breaks the rule when it loads, so a reader who knows the folder knows the name.

**The value says what the ledger holds, never the kind of thing it is.** Maintainer decision, 2026-09-27. `telemetry-aggregate` held what is left of an item-health month, so it is `item-health-summary`. A name for a kind of thing claims every ledger of that kind: a reader cannot tell from the folder which one it holds, and the next ledger of that kind has no name left. It was renamed while it held no files, so nothing moved.

It sits at the bottom of the contract graph rather than inside `backend/idhazh/ledger/`, because a contract may not import another part of `idhazh` (CLAUDE.md section 4) and a persisted shape is typed by it.

## Visual-design attempts

`visual-design-attempts` is an active raw-and-compact family with Explorer
consent. `VisualAttemptRow` is its contract. Its business key is
`(date, run_id, item_id, visual_id)`. Historical rows without the typed
outcome, floor evidence, identity or `model_reason` still read with nulls,
in either raw or compact Parquet. New writes copy the decision's identity and
optional [model explanation](../summarize/prompt.md#the-model-proposes-rows-code-binds-the-supplied-readings).
The explanation does not replace a refusal code and is not exported to item
health, logs, the digest or chart data. Explorer can query it as untrusted
ledger data, not as instructions or a validator finding.

Native Work files each validated visual decision and its extraction
measurements before faithfulness scoring. The row does not depend on sealing
the whole item. The writer uses the real run, attempt, work shard and
checked-out commit, and preserves the existing producer identity with the
decision ID as its suffix. Separate actual decisions therefore do not replace
one another during standard work-unit settlement.

The standard writer files immutable Parquet under
`state/raw/visual-design-attempts/<YYYY>/<MM>/<DD>/<file_id>.parquet`.
Only Work writes that raw tree, and Assemble delivers it. Work seals each
completed attempt in its receipts archive and Assemble verifies and lands it
independently of the sealed item Record output, so a later failure does not
erase the attempt or turn an incomplete item into a publication candidate.
Assemble does not write a second attempt record.

`compact-visual-design-attempts` owns both that raw root and
`state/compact/visual-design-attempts`. Standard packing preserves all rows,
including their identities. The [retention reference](../../concepts/config/retention-ages.md)
defines its yearly expiry. There is no aggregate family or permanent
summary.

## Families and ledgers

`config/ledgers.json` says which families and ledgers exist, what lifecycle status each family is in, and where each ledger sits. `backend/idhazh/contracts/ledgers.py` is its shape and `backend/idhazh/ledger/paths.py` loads it once, when the module loads. `python backend/utilities/ledger_families.py --file <path>` prints it, family by family, and counts only the named files. Repeat `--file` for more paths relative to `state/`. It never counts every file in a ledger.

A **family** is one top-level folder under `state/`. `content-similarity-judge` is one family holding many ledgers; most families hold one ledger of the same name. A family carries what is decided for the folder as a whole: its `name`, its `lifecycle_status`, a one-line `description` of what it holds, the UTC day it was `onboarded`, and its `ledgers`.

A **ledger entry** names one registered storage address. It carries its `name`,
`grain`, directory `prefix`, explicit `publish_to_data_explorer` consent, and
the `suffix` a day file needs. A day directory carries no suffix. The prefix
keeps the family's folder and the whole nest. A ledger under both storage roots
carries no suffix either ([A ledger under the two roots](#a-ledger-under-the-two-roots)).

### Explorer consent and its runtime catalog

Every entry must declare `publish_to_data_explorer` as `true` or `false`.
There is no default, and strings or numbers are refused. True permits offering
and selecting the ledger in the Data explorer; false permits neither. Only
`raw-and-compact` entries can opt in. Consent does not promise that files exist,
and a paused or retired family can retain consent for its recorded history.
This is a publication choice, not secrecy: the repository is public.
Every registered production Parquet ledger opts in. Pipeline-test tables follow
the consent of their underlying ledger but remain separate
([Explorer sources](../publishing/how-the-query-door-answers-a-written-question.md#source-and-session)).

`frontend/src/lib/data/ledger-catalog.ts` validates the grouped JSON and derives
an immutable flat lookup. Entries keep their checked, relative POSIX prefix;
families retain their metadata and grouped entries. `get(name)` returns an
entry or no match; `require(name)` refuses an unknown name. Neither guesses a
folder. Name and prefix segments use lowercase words separated by hyphens.
The parser checks required metadata, real UTC onboarding dates, grain and
lifecycle vocabularies, duplicate names, family agreement, grain fields and
overlapping compact prefixes before exposing the lookup.

The browser registry adapter and Node staging code share this pure parser.
`configured-catalog.ts` imports the named committed JSON with a JSON import
attribute, with no browser or server-only dependency. The backend field-set
test is `test_frontend_registry_shape.py`; the vocabulary and segment-grammar
test is `test_frontend_vocabularies.py`. Bounded catalog mutations and native
Node imports are covered by `ledger-catalog.spec.ts`.

`publish_to_data_explorer` in the validated `config/ledgers.json` entry is the
only publication consent. `config/idhazh.json` has no second allowlist. The
site build uses the registry entry for membership and prefix; it copies the
consented compact indexes and the files they name. The initial conversion
preserved the previous membership exactly, without making its count an
invariant. The [committing guide](../publishing/committing.md) owns the staging
and publication rules.
The frontend query door now uses the parsed catalog for membership and paths.
`LedgerName` is a string there; a page keeper holds the immutable catalog used
to validate names and compose paths. Ordinary panels and disk reads use the
configured catalog, while the Data explorer binds a reader to the catalog it
fetches for its source. Pure path helpers take that catalog explicitly. This
removes duplicate frontend name and folder lists without changing stored paths
or which source answers a request.

Four builders locate the files of a ledger the door does not file - one JSON file a day, or one folder a day - in two pairs:

| Builder | Answers |
| --- | --- |
| `path(state_dir, ledger, covers)` | where the rows covering this period go, as a `Path` |
| `relpath(ledger, covers)` | the same address, POSIX and relative, for a log line or a manifest |
| `tree_root(state_dir, ledger)` | the folder that holds every file of this ledger and nothing else - what a reader walks, whether the ledger files by day file or by day folder |
| `tree_relpath(ledger)` | the same folder, POSIX and relative, for a log line or a manifest |

`covers` is the period the rows describe and never the day the job woke (CLAUDE.md section 2). A dated ledger handed nothing raises - `path` does not guess, because a guessed period files a row where nobody will look for it. `tree_root` is a builder of its own rather than `path` with no period, so `path` keeps that refusal.

Every ledger has a prefix, so nothing sits loose at the top of `state/`.

Because the extension is data on the entry, a builder cannot emit the wrong one.

## A ledger under the two roots

A ledger that goes through the ledger door files under two roots rather than one: what a writer wrote under `state/raw/`, and what compaction left under `state/compact/` ([persistence.md](persistence.md)). Its grain is `raw-and-compact`, and a new ledger is born at it ([Onboarding and offboarding](#onboarding-and-offboarding)). Most door ledgers are a family of their own, such as `gardener`, `seen` or `item-health`. The similarity judge's door ledgers file inside their family's folder, at `content-similarity-judge/<ledger>`: `pair-verdicts` and `threshold-history`, and `holdout-pairs`, the hand marks a person harvests.

**For this grain the `prefix` is the path inside each of the two roots.** Everywhere else it is the path from `state/`, but `["gardener"]` means `state/raw/gardener/` and `state/compact/gardener/`. The prefix starts with the family name and ends with the ledger's own value. A ledger that is its own family keeps `[<value>]`; a ledger inside a family may have any number of folders between the family and the value. The registry refuses a door ledger whose folder sits inside another door ledger's folder, because a walk of the outer ledger's raw days would read the inner ledger's files.

**The four builders above refuse the grain by name.** `path`, `relpath`, `tree_root` and `tree_relpath` each answer with an error that names the ledger and points at the ones that build its addresses: `raw_path`, `compact_path` and `compact_index_path`, with `raw_root` and `compact_root` for the folders a reader walks. So nothing builds a single-file address for a door ledger by accident. `ledger_families.py` counts the named files under each root on a line of its own.

**No ledger files CSV.** `backend/tests/contracts/test_no_csv_ledger_is_left.py` holds three facts: no registry entry carries the `.csv` suffix, and only the three JSON day ledgers it names file outside the door; `.gitattributes` names no union merge driver; and `git ls-files` finds no CSV file under `state/`. `backend/tests/contracts/test_door_ledgers_keep_no_csv_path.py` holds each door ledger to a compaction of its own, and every declaration to folders the registry builds.

This rule concerns committed row storage. Scratch CSV passed between jobs of one workflow and derived browser CSV under `frontend/public/` are not ledger storage. Their `csv_row` and `from_csv_row` codecs and browser readers still have callers.

**The local faithfulness label file is not a registered ledger.** `evals/labels.py` and `utilities/label_queue.py` can append to `state/labels.csv`, but no instance is committed. [Its retention rule](../../concepts/adaptive-pruning.md) keeps it forever. Before registering or committing it, obtain a retention decision: a new door ledger's yearly expiry would shorten that rule, and the no-CSV test refuses a committed CSV instance.

### Cluster observations

`story-clusters` binds the grouping counts, accepted UUID state and (`2026-12-13`
onward) scalar clustering, topology, guardrail and runtime rollups to the exact
digest, recipe, Assembly commit, accepted base and source run, written as typed
Parquet (`idhazh_typescript.ledger.parquet`) over the warm leased
`/api/2026-12-10/record-story-clusters` route on `services/cluster-stories`
through `packages/ledger-file-writer/src/story-clusters-ledger.ts`. The raw
file's writer identity links the typed publication receipt to Task Performance
when that reading is available. The completed count covers distinct articles in
this digest whose full representation completed, not title passes or earlier
articles in the request window, and completed plus today's skipped articles sum
to `items_published`. Historical `2026-12-07` rows remain readable with `null`
on all rollup columns.

The ledger opts in to the Data explorer for UUID lifecycle and per-run
clustering evidence. `active` contains SHA-256 keys of already published
canonical article addresses, not URLs, article text, vectors or article source
metadata. `lifecycle` contains only UUIDs, states and UTC clocks, including the
survivor of a merge. Assembly reads `active` for matching, never `lifecycle`.

The ledger's business key is `(date, observation_revision)`
(`STORY_CLUSTERS_KEY`), so raw, compact and live daily, monthly and yearly
containers preserve every accepted intraday revision in ascending
`(date, observation_revision)` order while refusing conflicting observations at
the same `(date, observation_revision)`. Compact-index row counts track distinct
`(date, observation_revision)` keys, keeping legacy single-row daily compact
files (`2026-12-08` through `2026-12-12`) and multi-revision days valid under one
invariant. Assembly reads named dates from onboarding through the requested UTC
day, bounded by the
[compaction retention](../publishing/ledger-compaction.md#yearly-expiry),
reading late raw files beside the authoritative compact periods rather than
instead of them, and resolves active UUID continuity from
`max(observation_revision)` per day (`readAcceptedStoryClusters`), carrying
forward same-day terminal entries even when a merge's survivor later expires.
Missing, unreadable or lost evidence refuses the read. Manual range pruning is
refused because it would remove accepted evidence while still inside the
retained window.

`story-grouping` is retired, but its historical rows remain readable at their
own paths. Its compaction stays active so raw observations are not stranded.

### Task Performance

`task-performance` is an active standalone raw-and-compact family. It opts
into the Data explorer, with a budget for its compact indexes once they
exist. The [Task Performance API](../../reference/task-performance-api.md) is the producer through the
shared writer. Digest delivers its declared tasks through the
[ordinary publisher](../publishing/committing.md#evidence-is-not-permission).
`compact-task-performance` owns both roots and uses the
[standard live retention chain](../publishing/ledger-compaction.md).

The [row contract](schemas.md#task-performance) settles on
`(date, run_id, pipeline_name, task_name, shard)`. The writer uses the matching
generic pipeline and task identity, with a stable producer, so a higher attempt
replaces only the same task. A late file can reopen a packed period without
discarding tasks the retry did not run. Use a
[named month range](../publishing/ledger-compaction.md#a-late-file) for
historical arrivals outside the scheduled rerun window.

The serving-column migration replaces named raw files with new receipts for
the same work units and repacks named compact files with refreshed index
sizes and hashes. It preserves measured cells, attempts and host links.
The new raw receipts carry the current stamp; packed rows keep their
original stamps. Previous receipts remain in Git history, and readers accept
late files from runs that started before the change. Historical
`host-fingerprint` observations keep their separate capture contract.

### Harvest corpus runs

`harvest-corpus-runs` is an active raw-and-compact family with public Explorer
consent. `HarvestCorpusRun` owns its scalar receipt. Its initial explicit
`2026-12-06` version has no older public format; later incompatible changes
must ship a read-side migration. The shared writer adds its normal identity
columns without duplicating the receipt's `run_id` or `attempt`.

Settlement preserves `(date, run_id, attempt)` before highest-attempt
work-unit ranking. Identical receipt copies count once; contradictory cells
for that key refuse the read or packing without discarding either source.
Other ledgers keep their existing settlement. Filing uses the original
`observed_at_utc` day, including on push retries; `digest_date` is provenance
and does not choose the raw folder.

`compact-harvest-corpus-runs` owns both registered roots and follows the
[standard live retention chain](../publishing/ledger-compaction.md).
Pausing the writer does not pause packing or erase its history. The public
index ceiling is 2,200 gzip-5 bytes per index, matching the task-performance
ceiling; registering consent does not create data or a second public writer.
Scheduled and manually started Digest assemble publication files only its
independently verified attempt receipt through the optional corpus group.
Native preparation alone grants no mandatory ledger staging authority; a valid
digest can publish without a corpus update. See
[publication policy](../publishing/committing.md#the-caller-owns-recovery-policy).

### The rule a judge ledger follows

A judge ledger is one the council or the similarity judge's code writes: the council's own record of each step of its night, and the `content-similarity-judge` ledgers its code writes - `pair-verdicts` and `threshold-history`. All of them follow the rule below, so a reader who joins two of them meets one vocabulary.

`holdout-pairs`, the hand marks, sits in the same folder and files through the door too, but a person writes it with `services/content-similarity-judge/src/build-holdout-sheet-cli.ts --harvest` through `@idhazh/ledger-file-writer`, so only the first two lines of the rule reach it: its row declares none of the door's names, and it has no `shard` field. Its key is the pair, `left_url` and `right_url`, never a run, because a pair marked again is still one pair, read with its newest mark ([persistence.md](persistence.md#reading-a-whole-ledger)). It files under the day the marks were made.

The council's own record has its door row contract: `CouncilRunRecord` in `backend/idhazh/contracts/council_run_record.py`. It names a step and a part. Its rows cross from one council job to the next in a scratch CSV file, which reads only this current shape; a row already filed keeps the schema stamp it was written under. The TypeScript collector files each judged date through the shared ledger writer in `save_council_results`.

The collector uses one writer identity for the night. Similarity settlement names `stages.file_pair_verdicts` as the producer of pair rows and `stages.review_thresholds` as the producer of threshold rows. A runner's report, `SimilarityRunnerRowSchema` in `services/content-similarity-judge/src/declare-similarity-runner-row.ts`, is a scratch file in the run's upload, not a ledger row. Its TypeScript declaration owns CSV admission and retains the `story-similarity-runner-report` stem and `2026-12-10` stamp. Settlement counts the admitted runner reports onto the night's threshold-history row.

`pair-verdicts` and `threshold-history` use `SimilarityPairRowSchema` and
`SimilarityThresholdStoredRowSchema` under
`packages/common-contracts/src/similarity-judge/`. The registered Python door
reads their native metadata and admits rows through the fixed
[ledger bridge](persistence.md#the-door); the native schemas are their only row
declarations and publication column source. This is a per-ledger route:
`holdout-pairs` keeps its existing Python declaration and lifecycle.
A pair verdict names its draw slice, sampling chance and work part; its key is
`(date, run_id, work_part_index, pair_key)`. A threshold history row describes
the whole run; its key is `(date, run_id)`. Both use the Council run and file
under the judged date. The pinned day reader uses only the days planning and
settlement name. The independent threshold replay still reads saved attempts
through the shared ledger reader. The TypeScript [judge settlement](../publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
validates and files these rows; the producer IDs above are part of provenance,
not Python import paths.

| Rule | What it requires |
| --- | --- |
| The row declares none of the door's names, and `run_id` only as the council run | The door writes `ledger`, `covers`, `run_id`, `attempt`, `job`, `shard` and `unit_id` on every row it files ([persistence.md](persistence.md#the-door)), and a row field with one of those names takes that cell's place. The council run is also the run that files a judge row, so the two agree on `run_id`. |
| A row about one part of the split names the part `work_part_index` | A row that needs the count names it `work_part_count`. `pair-verdicts` names its part this way; `threshold-history` describes a whole run and names no part. |
| The key includes `run_id`, and `work_part_index` on a row about one part | Two runs, or two parts of one run, never settle into one record. |
| The job that saves the council's results files the rows | The [collector](../publishing/llm-council.md#units-judge-and-only-the-collecting-job-writes) files `council-run-records` and tenant rows through the same ledger writer. A tenant names its own producer. A person files `holdout-pairs`, so this rule does not reach it. |
| Rows are filed under the judged date | The `date` cell decides the file, never the day the council ran. |

### Feed planning evidence

The `feed-ingest-plan` family has exactly four siblings:
`discovered-articles`, `selected-articles`, `feed-health-state` and `plan-runs`.
The TypeScript planner writes their declared current schemas through the
shared writer. Native persistence, stored-row reads and compaction support
their minimal file envelope without generic work-unit identity.

Settlement uses the keys in `ledger/keys.py`. Discovery keeps the global
earliest URL sighting. Selected, health and run rows preserve their declared
execution and attempt facts; duplicate storage representations count once,
and genuinely dispatched earlier attempts remain visible. Other families'
identity and settlement protocols are unchanged.

Selected metadata has no article text. Its text-bearing artifact is separate
from committed ledgers and explorer consent. The exact fields and privacy
boundary are [the ledger reference](../../reference/feed-planner-ledgers.md).
There is no obsolete planner ledger, snapshot head, compatibility reader or
dual writer registered beside these formats.

The four current index prefixes replace the six removed planner index
budgets without increasing their limits. A consented ledger with no compact
folder is reported as not weighed by the existing bundle gate; registration
does not require fabricated empty indexes. Once compact files exist, missing
indexes fail the gate, as does a stale or unregistered payload key. The native
retention-size check still requires and validates every consented ledger's
index cap. Other payload limits are unchanged.

The TypeScript file-envelope vocabulary must name the same ledgers as Python.
The council's import test reads only a named dependency list; registration adds
the new row contracts to that list without relaxing the import boundary.

Every task is named `compact-feed-ingest-plan-<ledger>` and enrolled in the
gardener's explicit `task_names`. The declarations use the approved live
retention chain: compact after 1 whole day, retain daily files until 45 whole
days after the month ends, pack months into years 93 whole days after the year
ends, and expire yearly files 36 calendar months after their UTC end.
The monthly window is forever. The bounded integration tests compare a dry
run with a live pass, then repack a late attempt without losing earlier
attempts. No production digest writer or label changes.

## What the registry refuses when it loads

The check runs when the config loads, so each of these stops the build with the offender's name in the message:

| The registry | Why it is refused |
| --- | --- |
| leaves a `LedgerName` member out of every family | the gardener's `trials` task empties every directory under `state/` that no task owns and the registry does not claim, so a missing ledger is a production folder the trial sweep would empty |
| lists one ledger twice in a family, or in two families | two entries are two answers about one ledger, and two families are two statuses for it |
| lists one family twice | one folder with two lists would have two statuses |
| lists a ledger whose prefix does not start with its family's name | the ledger would sit in one folder and take another folder's status |
| gives any ledger no prefix at all | its files would sit loose at the top of `state/`, in no family's folder |
| holds a member whose Python name is not spelled from its family and its value | a Python name that says something the value does not is a second name a reader has to learn - the rule is in the section on typed names above |
| gives a `raw-and-compact` ledger a prefix that does not start with its family and end with its value | the door writes under the prefix but the envelope still carries the ledger value, so both ends are load-bearing |
| gives a `raw-and-compact` ledger that is its own family any prefix other than `[<value>]` | a self-family ledger has no folder between the family and the value |
| gives a `raw-and-compact` ledger a prefix inside another door ledger's prefix | the outer ledger's raw-day walk would read the inner ledger's files |

The first row is what the registry is for. The claim used to be a hand-written Python set, and a ledger somebody forgot to add to it was a production directory the trial sweep quietly emptied. It is now a build that will not start.

## The three lifecycle statuses, and what each one changes

`active` is written and read. `paused` is not written in production now and will resume. `retired` is no longer written and is not coming back. What a ledger's indexes record while its family is paused or retired, and at every other stage of its life, is [ledger-lifecycle.md](ledger-lifecycle.md).

**All three are claimed, so all three are protected.** The status says what a writer may do, never whether the rows survive. Deleting a family's data for good is something a person does on purpose, never a side effect of a status change.

**The write path reads the status on every write.** One function decides: `accepts_new_rows` in `backend/idhazh/ledger/lifecycle.py`, which reads the family's status from the registry each time it is called. Every route that writes new rows asks it before it writes: the ledger door ([persistence.md](persistence.md)) for every raw write from a pipeline job, and the writers of the ledgers outside the door - the day record, the digest fragment, the trace sink once per shard, and the similarity judge's score distribution and archive. Two rules hold, and both are the maintainer's:

- A production write into a paused or retired family is skipped with one warning naming the ledger, its family, the status and the rows not written, and the run carries on. A status is a decision about one folder, and a run that stopped on it would cost every other family its rows.
- The passes that compact closed days and age out old rows keep running over a paused or retired family. To freeze its old rows as well, pause the pass that deletes them: a status says whether new rows are written, never how long old ones are kept. Those passes never ask, and the ledger door exempts a compact-tier write and any write from `migrate`, `run-tasks` or `history`, because each of those files rows again that were already recorded - skipping one after its source was deleted would lose rows while the run reported success.

**The check sits at the write, never in the path builders.** `path`, `tree_root` and `relpath` also serve readers, and a paused family is still read.

**Isolated council trials are the narrow raw-write exception.** The maintainer
approved it on 2026-10-11 UTC. An explicitly selected paused manual judge may
write raw rows into a paused family only under its run/attempt/judge trial root.
The council opens a scoped authorization during settlement; the ledger checks
the exact state root, run and attempt on every raw write. A different
`state_dir` alone grants nothing. Retired families, production roots and writers
outside the raw door keep their existing gate. Trial rows never enter
publication. [Council trials](../publishing/llm-council-dates.md#a-paused-trial-cannot-enter-publication)
owns the selection and isolation rules.

**Pause a judge before pausing any family it commits into.** The council refuses
an active judge if any of its committed ledgers belongs to a paused or retired
family, naming the judge, ledger and family before work starts. The judge's own
declaration controls whether it runs; the family controls whether rows are
written. They need not have the same status. Pausing a judge leaves other writers
into an active family unchanged. See [judge status](../publishing/llm-council.md#each-registered-judge-declares-whether-it-runs).

**What pausing a family costs, beyond its own rows.** The on-demand browser
suite builds its canary day through the same writers, so pausing a family
thins that fixture too. A paused `digest-fragments` stops the first run of a
new day from publishing it at all: the day is assembled from the fragments on
disk, and a day with none is refused. A paused `visual-prunes` stops the cleanup
record while the cleanup itself still runs, because the record goes through
the ledger door from the assemble job, which is not one of the maintenance
jobs; nothing reads those rows yet, and the cleanup deletes nothing today.

## Onboarding and offboarding

**What a new ledger owes.** A new ledger files through the ledger door from its first row. It owes every edit below, each in the file named beside it. The reader-side contract, binding and registration must be present before its writer emits rows. Maintainer approval on 2026-10-24 permits the D3 observation ledger to land those reader-side pieces before producer wiring; the later writer still uses the same registered door. The check at load time, or the test named beside an edit, refuses a change while one of its required pieces is missing.

- **Lifecycle.**
  - A family in `config/ledgers.json` with `lifecycle_status` `active`, a one-line `description` and the UTC day it is `onboarded`, holding the ledger's entry: grain `raw-and-compact`, explicit `publish_to_data_explorer` consent, and the `prefix` it files under inside `state/raw/` and `state/compact/`, which starts with the family's name and ends with the ledger's own value. A ledger that joins a family adds only its entry to that family's `ledgers`, and the family's status covers it from its first row.
  - Its `LedgerName` member in `backend/idhazh/contracts/ledger_name.py`, spelled from its value and its family ([One typed name for one ledger](#one-typed-name-for-one-ledger)).
  - Its value in `config/ledgers.json`, which the frontend catalog validates before a reader can use it. Do not add a second frontend name or folder list; `ledger-catalog.spec.ts` covers catalog membership and prefix-based path composition. The TypeScript file-envelope vocabulary, `LedgerNameSchema` in `packages/common-contracts/src/schemas/envelope.schema.ts`, names the same ledgers, and `test_native_typescript_bindings.py` holds the two lists in step.
  - When the entry consents to the explorer, one key for its index folder in `page_weight.payload_ceilings_bytes` of `config/idhazh.json`: `state/compact/<prefix>/index/`, at least twice the heaviest index its compaction window can reach. `test_every_published_ledger_bounds_its_indexes_at_twice_their_longest` refuses a consented ledger with no key and a key for a ledger with no consent. A ledger with no packed file yet is reported as not weighed by the bundle gate, so the key costs nothing before the first compaction.
- **Write and read.**
  - Its key and row contract in `_DOOR_SHAPES` in `backend/idhazh/ledger/keys.py`, and a preference in `_PREFERENCES` where two of its repeated rows can disagree. A preference stays in code because it is a callable, and a callable is not JSON. A row contract the council's verbs would otherwise import - a judge's - goes in `_JUDGE_DOOR_SHAPES` in the same file instead, which imports it only when its ledger is first asked about. So the council's import closure does not grow, and a judge deleted from the tree leaves every council verb running.
  - A writer that files its rows through `ledger.persist` and hands it a `WriterIdentity` (`backend/idhazh/contracts/file_envelope.py`): the run, attempt, job, shard, producer and commit. The ledger names every file from that identity ([persistence.md](persistence.md#the-door)), so a writer never builds a file name.
  - Its row in `REGISTRY` in `backend/idhazh/ledger/staging.py`: what writes it, and which `digest.yml` commit job stages its files.
  - Its TypeScript row contract, a `<Name>RowContract` exported by `packages/common-contracts`, and its entry in `ENTRIES` of `backend/tests/ledger/test_ledger_column_parity.py`, which holds the contract's columns and stamp to the Python model's. A ledger whose row TypeScript owns, as the planner's and the judges' are, goes in that test's `OWNED_IN_TYPESCRIPT` instead. `test_every_raw_and_compact_ledger_is_held_or_named_as_not_held` refuses a registered raw-and-compact ledger that no list names. See [what holds the copy in step](schemas.md#python-owned-ledger-rows).
- **Retention and gardener.**
  - A compaction declaration, `config/gardener/compact-<folder>.json`, where `<folder>` is its prefix with each `/` written `-`. `compaction_task` in `backend/idhazh/config.py` builds that name, and `test_a_compaction_and_a_door_ledger_come_together` refuses a door ledger without one.
  - That task's name in `task_names` of `config/gardener/config/idhazh_gardener.json`. The gardener loads only the declarations named there.
  - The standard [Parquet retention policy](../../concepts/config/idhazh-gardener.md#the-compaction-declarations-that-ship): live daily, monthly and yearly packing with yearly expiry. The Gardener contract checks that every production Parquet ledger reaches it.
  - Its entry in `backend/tests/contracts/test_gardener_config.py` - the ledger in `RETENTION_LEDGERS`, or its task in `MOVED_LEDGER_TASKS` - which `test_every_ledger_uses_the_approved_live_retention_chain` reads, so a compaction missing from both is refused. A switch ships in dry run, and the commit that turns one live names the maintainer's decision in its message; no test holds that list (maintainer ruling, 2026-10-11).

**Pause or retire a family.** Change its `lifecycle_status`, and nothing else. Nothing is discovered, and nothing is a hand-list somebody can forget. The next write of new rows into it is skipped with one warning, and its old rows are read and aged as before: its compaction keeps packing them, and its yearly expiry keeps deleting what is older than its window.

**Remove a family's rows for good.** Retire the family first, so no run writes it again. Deleting what it holds is then a person's decision, made on purpose and never by a status change ([The three lifecycle statuses](#the-three-lifecycle-statuses-and-what-each-one-changes)).

**Remove a ledger.** Reverse the steps above in one change, because the registry refuses a member with no entry and an entry with no member. Delete its writer and loaders, its row contract and fixtures, its key and row contract in `_DOOR_SHAPES`, its row in `REGISTRY`, its TypeScript row contract and its entry in the column parity test, its compaction declaration and its name in `task_names`, its entry in `test_gardener_config.py`, its `LedgerName` member, its entry in `config/ledgers.json`, its value in the TypeScript `LedgerNameSchema`, and its index ceiling in `page_weight.payload_ceilings_bytes` when it consented to the explorer. Then delete its folders under `state/raw/` and `state/compact/`, and the entries the publication inventory still names for it. Nothing is migrated: an older commit reads the state it wrote, and git keeps the two together.

```mermaid
%%{init: {"theme": "base", "htmlLabels": false, "themeVariables": {"background": "#ffffff", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f1f5f9", "clusterBorder": "#64748b", "titleColor": "#1f2937", "edgeLabelBackground": "#f8fafc", "fontSize": "14px"}}}%%
flowchart TB
  subgraph ONBOARD["What a new ledger owes - one change makes every edit"]
    ENTRY["config/ledgers.json<br/>a family: lifecycle_status, description, onboarded<br/>its entry: grain raw-and-compact, prefix"]
    MEMBER["contracts/ledger_name.py<br/>its LedgerName member"]
    SHAPE["ledger/keys.py<br/>its key and row contract in _DOOR_SHAPES"]
    STAGE["ledger/staging.py<br/>its writer in REGISTRY"]
    TASK["config/gardener/ compaction declaration<br/>named in task_names, live packing,<br/>36-month yearly expiry"]
  end

  subgraph LOAD["Load time - idhazh/ledger/paths.py"]
    READ["read and validate the config"]
    BIJ{"families, ledgers and LedgerName<br/>agree?"}
    REFUSE["build stops, naming the offender"]
    REG[("the registry, in memory")]
  end

  subgraph WRITE["A run writes - idhazh/ledger/persist.py"]
    PERSIST["ledger.persist<br/>rows and a writer identity"]
    STATUS{"family active?"}
    SKIP["nothing written, one warning"]
  end

  RAW[("state/raw/ under its prefix")]
  COMPACT[("state/compact/ under its prefix")]
  GARDEN["the gardener's compaction task"]
  PRUNE{"directory a family in the registry?"}
  KEEP["kept, whatever its lifecycle_status"]
  EMPTY["treated as a trial tree, emptied"]

  ENTRY --> READ
  MEMBER --> READ
  READ --> BIJ
  BIJ -->|"no"| REFUSE
  BIJ -->|"yes"| REG
  REG --> PERSIST
  SHAPE --> PERSIST
  STAGE --> PERSIST
  PERSIST --> STATUS
  STATUS -->|"no"| SKIP
  STATUS -->|"yes"| RAW
  TASK --> GARDEN
  RAW --> GARDEN
  GARDEN --> COMPACT
  REG -->|"the trials task asks"| PRUNE
  PRUNE -->|"yes"| KEEP
  PRUNE -->|"no"| EMPTY

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef decision fill:#ffffff,stroke:#475569,stroke-width:1.5px,color:#1f2937;
  classDef yes fill:#f0fdf4,stroke:#166534,stroke-width:1.5px,color:#166534;
  classDef no fill:#fef2f2,stroke:#991b1b,stroke-width:1.5px,color:#991b1b;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1f2937;
  classDef sysOps fill:#f1f5f9,stroke:#475569,stroke-width:1.5px,color:#475569;

  class ENTRY,MEMBER,SHAPE,STAGE,TASK,READ,PERSIST,GARDEN stage;
  class BIJ,STATUS,PRUNE decision;
  class KEEP yes;
  class REFUSE,SKIP,EMPTY no;
  class REG,RAW,COMPACT ledger;
  class ONBOARD,LOAD,WRITE sysOps;
```

In one line: a ledger exists because a family lists it; the families, the ledgers and the typed names must agree or the build stops; a writer reaches `state/raw/` only through the door, and only while its family is active; the gardener's compaction moves what the writers left into `state/compact/`; and the gardener's `trials` task empties only what no task owns and the registry does not claim.

The diagram draws the edits and the one write. The table below names the module behind each step.

## The modules behind the door

`backend/idhazh/ledger/__init__.py` is the door itself, and every caller reaches the ledger through it - `from idhazh import ledger`, then `ledger.X`. It holds imports and one `__all__` and nothing else, so a name can move between the modules below without a caller changing. The split is for whoever maintains the ledger; a caller never sees it.

| Module | The one question it answers |
| --- | --- |
| `__init__.py` | which module holds the name a caller asked for |
| `paths.py` | where a ledger's file lives: read from `config/ledgers.json`, or built under `state/raw/` and `state/compact/` |
| `keys.py` | what makes two rows of one ledger the same record |
| `filenames.py` | what one writer's file is called, and how that name reads back |
| `csv_file.py` | how a contract writes its rows as one CSV document - a scratch file one job hands the next, or the label file a person appends to - and how such a file's header is checked |
| `rows.py` | how a caller puts rows into a ledger and gets them back out |
| `lifecycle.py` | whether a ledger takes new rows now |
| `staging.py` | who writes each ledger, and which commit label's job stages it |
| `persist.py` | the one door a contract payload takes to disk as parquet or JSON lines, and back |
| `raw_files.py` | which raw files hold a ledger's current rows - the highest attempt at each work unit, oldest first - and what those rows are |
| `ledger_files.py` | which files - yearly, monthly, daily or raw - hold one ledger's current rows, and what they are |
| `day_removal.py` | which door files hold a range of days, and each one rebuilt without them |
| `window_inputs.py` | which paths reading named days opens, so a sparse checkout can fetch only them. Imported by its own name, because a name added to the door joins what every council verb loads |
| `stored_output.py` | whether named raw and compact files agree with their stored identities and compact indexes |
| `published_columns.py` | whether the ledger files the site publishes carry the columns their row contracts declare |
| `arrow_schema.py` | which column type each field of a contract becomes |
| `parquet.py` | how rows become a parquet file and back - the only module that imports pyarrow |
| `json_lines.py` | how rows become a JSON-lines file and back |

**`ledger.persist` is the function, never the module.** The door re-exports the function under its module's own name, so `from idhazh.ledger import persist` hands back the function and the module's other names are out of reach through it. A module inside the package that needs `read_envelope` or `load` imports them from `idhazh.ledger.persist` directly, as `raw_files.py` does.

One edge in that graph carries a reason rather than a preference. **`paths.py` imports nothing from `keys.py`**: where a ledger lives and how its rows settle are two questions that change for different reasons, and one module holding both is how a path edit starts moving a settlement rule.

## Row files are named by the ledger package

A producer hands the ledger its rows and the identity of the writer, and the ledger decides what the file is called. A caller that builds its own name is a caller that will disagree with the parser the next time either of them changes, and the two are a day apart in the same package.

One module outside may ask, and none may carry a copy. `backend/idhazh/path_classes.py` answers whether a committed path was written by exactly one writer, which it can only do by reading the pattern that minted the name - so that pattern is public for it, and inlining a second copy of it is the thing being refused.

## Design rationale

**Contracts precede logic inside one coherent cutover.** The new planner's
registration, native storage, current readers/writers and required cleanup
change together. A registration alone cannot make a minimal new envelope
readable. Explorer consent remains an explicit entry setting, not a side
effect of storage registration.

**The set of ledgers is a config file, not a Python set and not a glob.** Maintainer decision, 2026-09-26.

A frozen set in Python was what this replaced, and it is the defect rather than the alternative. The state cleanup of the day subtracted the set from the children of `state/` and treated the remainder as a trial run's tree, so a ledger left out of the set was a production directory it emptied. One ledger was exactly that: a real ledger, written by a stage, absent from the set - and its 90-day trial sweep emptied it well before the 14-month window its own retention knob promised. Nothing in the old design could catch it, because a missing name reads as a name that was never meant to be there.

A glob over `state/` was the other candidate and it fails twice. Its cost rises with the data (CLAUDE.md Guardrail #12), and it cannot tell a retired ledger from one that has never run - a ledger whose first write failed is simply invisible to a walk, which is the opposite of what a protected set needs.

The config carries where each ledger lives and each family's lifecycle status. It does not carry how the ledger's rows settle: a dedup key is a tuple and a preference is a callable, and a callable is not JSON. Merging the two into one table was considered and rejected - it re-couples two questions that change for different reasons, which is why `paths.py` imports nothing that answers the second one.

**A lifecycle status belongs to a family, and an address to a ledger.** Maintainer decision, 2026-09-27. A status is a decision about a whole folder: pausing the similarity judge means none of its ledgers is written, and a status stored on each ledger made as many edits as the judge has ledgers, which could disagree with each other. An address is a fact about one row shape - which folder, which grain, which file name - and two ledgers in one family still file differently. So the status is written once per folder, and the prefix keeps the whole nest so no builder has to ask the family anything.

**Flatten only the runtime lookup.** A browser or build script needs one checked
address per name, not a second authored registry. Deriving the lookup preserves
one family-wide lifecycle decision. Consent belongs to an entry because
registration protects storage, while publication is a separate choice; neither
family status nor the presence of files can safely stand in for that choice.

**The last three folders joined the registry rather than keep their own names.** `traces`, `day-metrics` and `digest-fragments` were built by their owning modules from directory constants, and the state cleanup of the day protected them from a list typed into the sweep beside the registry. That list was a second place to forget a folder, and each constant was a second spelling of where a ledger lives - the two defects the registry exists to remove. Each is now a one-ledger family, its maintainer composes its paths from the registry, and the one file name a maintainer minted, a digest fragment's, is minted inside the package like every other name under `state/`. None of them moved: each builder lands on the bytes it built before, and a test holds it.

**No module outside the package joins a ledger's name onto a root.** A hand-joined folder is right only until the registry moves the ledger, and then it reads a folder that no longer holds anything - which reads as a ledger with no history rather than as a fault. So every folder comes from `tree_root` or `tree_relpath`. `backend/tests/contracts/test_ledger_package.py` refuses a join of a `LedgerName` member anywhere else under `backend/`, and a typed `state/<family>` string in any module that is not a test.

**Retention stays with the pass that deletes.** A family's status says whether new rows are written. How long old rows are kept is answered by the retention passes, each from its own knob, and a window written here would be a second place to set it. So pausing a family does not freeze its old rows; pausing the pass that deletes them does.

**The field is `lifecycle_status`, not `state`.** `state` is already the name of the folder every ledger sits in, so `state: paused` in a file that describes `state/` reads as a claim about the folder. `lifecycle_status` says what it is - where in its life the family is - and no key in the file is named `state`. The Python enum is `LedgerLifecycleStatus`, so it cannot be mistaken for the `LifecycleStatus` that `contracts/taxonomy.py` uses for desks, lenses and feeds.

**The eval ledger is `summary-quality-evals`.** Each row measures one summary's quality; `summary-quality` stays free for fitted quality thresholds. Its ID folder, `summary-quality-evals-index`, was deleted on 2026-10-04 with the lookup it held; the [evaluation design rationale](../../concepts/evaluation.md#design-rationale) says why.

**A family carries no maintainer field.** Maintainer decision, 2026-09-27. A maintainer would say who answers for a family. One identity commits to this repository (CLAUDE.md section 8), so the field would hold the same value on every family and tell a reader nothing. The code that answers for a family is found by a search for its `LedgerName` members, because a module that reads or writes a ledger names it by its member and by nothing else.

**A root that tells one copy of a ledger from another is an argument to a builder, never a field on an entry.** The registry is one entry per name and the check above refuses a second, so a ledger that ends up sitting under two roots at once cannot express that as two entries - it would break the check on the first load. `prefix` is the nest a ledger sits in, and a builder that has to choose between two roots takes the choice from its caller and composes it with the same entry.

CLAUDE.md section 11 does not apply to this file. It is a config file this project authors, nothing but this repository reads it, and a file a person edits in place has no older copy for a later build to read - so it carries no `version` and no `changelog`.

**`Grain` is transitional and its declaring line says so.** [../../concepts/telemetry-intent.md](../../concepts/telemetry-intent.md) requires every tree under `state/` to reach one pattern, and `raw-and-compact` is that pattern. The other two grains are what that page has not yet removed: one JSON file a day (`day`) and one folder a day (`tree`). Neither holds CSV. They are recorded because both really are on disk: the registry is an honest map of today.

The frontend's query-door readers accept a name only when their bound catalog registers it. The configured catalog serves ordinary panels and disk reads; the Data explorer uses its fetched catalog. A new registry entry therefore needs no compiled frontend name or folder list.

**Planning attempts settle together, not file by file.** A partial retry can
contain fewer articles than the previous complete attempt. Discarding older
rows during packing would remove the only complete answer before the later
reader can verify completion. The six planning ledgers therefore keep each
attempt until that reader selects one. The `document-observations` ledger also
keeps every attempt: a partial retry cannot replace earlier immutable operation
facts, and the later feedback reader needs both.

**The candidate-model ledger and its files are removed, not retired.** Maintainer
ruling, 2026-10-24. No writer or reader remains for its verdict rows. The maintainer
chose to delete the 16 empty daily files and three indexes, remove the registry
family and both language names, and advance the file-envelope contract. No
historical decoder or compaction policy remains; the removed name is not
migrated because its committed data was deleted.

**The judge's pair verdicts and threshold history are two new ledgers, not new shapes under
the old names.** A changed shape under an old name is a breaking change in place and needs a
read-side shim, while a new name starts with no earlier row, so neither new contract carries
a shim and each one's version is the UTC day it was declared. The value says what the ledger
holds, and the family folder says whose it is. One ledger with a row-type column was
rejected: each row would leave about half its columns empty, or repeat the night's numbers
on every pair row.

**Both consent to the explorer, and their loaders sit in the judge's package.** The numbers
an operator reads to see where the two thresholds stand, and why they moved, are these
ledgers' columns, so the site carries their compact indexes and each has an index cap in
`page_weight.payload_ceilings_bytes`; the bundle gate is the alarm on how big those indexes
grow. The loaders are in the judge's package rather than in `ledger/rows.py` because every
council verb imports that module, and a judge deleted from the tree has to leave every
council verb running: the council's import test holds the two new contracts to the
judge-only list.

**The hand marks consent too, so the explorer offers the whole family.** `holdout-pairs` files
through the same door and packs under the same retention chain as the other two, so consent is
one flag and one index cap of the same size. The rows are already committed to a public
repository, so consent exposes nothing the repository does not already show; it lets an
operator query the marks beside the verdicts and thresholds without opening Parquet by hand.

## See also

- [state-ledgers.md](state-ledgers.md) - what each ledger answers, and why it files at the grain it does.
- [persistence.md](persistence.md) - the ledger door: parquet and JSON lines under `state/raw/` and `state/compact/`, and how the engine is swapped.
- [ledger-lifecycle.md](ledger-lifecycle.md) - what a ledger's indexes record at each stage of its life, a paused or retired family's included.
- [schemas.md](schemas.md) - the shape of a row, and the rule that decides whether a ledger partitions.
- [../publishing/retention.md](../publishing/retention.md) - the passes that age old rows out, whatever a family's lifecycle status.
- [../publishing/ledger-compaction.md](../publishing/ledger-compaction.md) - what a compaction declaration packs, keeps and expires.
- [../publishing/llm-council.md](../publishing/llm-council.md) - the council's night, its steps, and the record it keeps of each.
- [../../concepts/telemetry-intent.md](../../concepts/telemetry-intent.md) - the one pattern every tree under `state/` is moving to, and why `Grain` is transitional.
- [../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input, so no walk over `state/` decides which ledgers exist.
- [../../concepts/glossary.md](../../concepts/glossary.md) - family and ledger, each in one line.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #12, sections 2, 4, 8 and 11.
