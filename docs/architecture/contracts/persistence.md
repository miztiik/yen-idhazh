# Ledger Persistence Under state/raw and state/compact

**Last Updated**: 2026-12-26

How a contract payload reaches disk under `state/raw/` and `state/compact/`, how it comes back, and how the Parquet engine is replaced. The owner is the TypeScript package `packages/ledger-file-writer`; Python operator tools call its bounded command adapter in `backend/idhazh/native_ledger.py`. Historical files retain their recorded provenance, including the retired Python writer names. The registry and lifecycle statuses are [ledger-registry.md](ledger-registry.md), what each ledger answers is [state-ledgers.md](state-ledgers.md), and the shape of a contract is [schemas.md](schemas.md).

## The two roots

Everything the door writes sits under one of two folders inside `state/`, and nothing else:

```
state/raw/<folders>/<YYYY>/<MM>/<DD>/<file_id>.parquet    many writers, each file written once
state/compact/<folders>/daily/<YYYY>/<MM>/<DD>.parquet    one writer: what a compaction left
state/compact/<folders>/monthly/<YYYY>/<MM>.parquet
state/compact/<folders>/yearly/<YYYY>/<YYYY>.parquet      only where the compaction packs years
state/compact/<folders>/index/<period>.json
```

`<folders>` is the registry `prefix` for that ledger inside the door root. Most door ledgers' prefix is their `LedgerName` value. A ledger inside a family files under the family's folder: the similarity judge's pair verdicts file under `content-similarity-judge/pair-verdicts` while the file envelope still says `pair-verdicts`. A **tier** is `raw` or `compact` - which root. A **period** is `daily`, `monthly` or `yearly` - how much time one compact file covers. The two words are never swapped.

**A raw file carries a minted name; a compact file carries a date.** Raw has many writers that never coordinate, so the minted `<file_id>` is what stops two of them taking one path. A compact period has exactly one writer, so its path is the period it covers and a reader can compute the address.

The native path modules in `packages/ledger-file-writer/src/ledger-paths.ts` and `maintenance/name-period-sources.ts` are the only production builders for these addresses. Writers receive an absolute process-local root, then return checkout-relative POSIX paths in receipts and refusal payloads. The builders refuse a path outside the two roots, including traversal and symlink escapes. The Gardener reads only named sources, so it never discovers a path by walking either tree.

The repository's production root is `state/`. A trial compaction may name
additional state roots in `CompactionPolicy.state_roots`; below each one, the
same builders write `raw/<folders>/` and `compact/<folders>/`. A
`compact-trial-<folder>` declaration owns exactly those two folders for its
ledger, where `<folder>` is the ledger's door folder with `/` written `-`. The
production `compact-<folder>` declaration still governs production
retention and prune refusals.

`.gitattributes` gives every data file and index under the two roots `-merge`, because each has one writer and a text merge could only splice two writers' bytes into a file neither wrote. `*.parquet` is `binary`.

The path builders resolve each absolute state root once per process. The root's
location must stay fixed for that process. Candidate paths are still resolved
on every check, so a cached root never permits `raw/../scores` or a symlink
that takes a candidate outside the two roots. Error paths use the same cached
root. The persistence renderer does not resolve paths itself.

## The door

```ts
persistLedger(input) -> PersistLedgerResult
readStoredLedgerFile(input) -> StoredLedgerFile
readLedgerDay(input) -> LedgerDay
writeCompactLedgerFile(input) -> WrittenCompactLedgerFile
maintainLedgerPeriod(input) -> PeriodMaintenanceResult
```

A producer supplies validated rows, a registered ledger, a UTC period, its writer identity and the configured compression values. The writer mints both identifiers, builds the address, renders one typed file and commits it with a temp-file plus rename. A raw call with no rows is empty; compact calls retain typed files even when no row survives. A producer never invents a file name or footer.

`persistLedger` writes raw or compact periods. The Gardener's `maintainLedgerPeriod` reads named source files through `readStoredLedgerFile`, settles them through `LEDGER_DECLARATIONS`, and asks `writeCompactLedgerFile` for the staged result. Every compact row keeps the identity cells its raw writer supplied - `ledger`, `covers`, `run_id`, `attempt`, `job`, `shard`, `pipeline_name`, `task_name` and `unit_id`. The compactor identity is only in the file envelope. A compact file is refused when a row lies outside its period or belongs to another ledger. `built_from` records the named sources absorbed by the pack.

**A raw write into a paused or retired family writes nothing** and returns one structured warning ([ledger-registry.md](ledger-registry.md)). Compact writes remain available because they file stored rows again. Raw maintenance writes from `migrate`, `run-tasks` and `history` remain explicit exceptions.

**The readers validate the container they find, not the suffix alone.** Current writes carry `idhazh_typescript.ledger.parquet`. Historical `idhazh.ledger.parquet`, `idhazh.ledger.json_lines` and their allowed legacy pairs remain readable as provenance data, including corrected `host-fingerprint` files from `telemetry.silicon`. A reader proves the envelope, content digest, file identity, row identity and admission before returning a row. It never rewrites a historical file to change its provenance.

Judge contracts, their historical admission and settle keys are native
declarations under `packages/common-contracts/src/similarity-judge/` and
`packages/ledger-file-writer/src/admission/similarity-judge.ts`. The stored
reader verifies the file and row identities, then applies the ledger's own
admission to the original row date, run and attempt. The envelope stamped
`2026-10-20` accepts native Parquet provenance; older stamps remain bounded by
the historical writer-container pairs in the envelope contracts.

`packages/ledger-file-writer` is the importable TypeScript writer for that
boundary. A caller supplies a validated contract, registered ledger entry,
rows, output root, UTC period, writer identity and the configured raw/compact
compression settings; it returns written file metadata without owning a
planner, API, or GitHub integration. Raw files group rows by their own `date`
when present. Before writing, it refuses a raw row its readers would refuse:
`ledger`, `covers` and writer cells must match the file's, except a
source-run ledger's `run_id`. The error names the cells, never their values.
Compact files retain each stored row's identity and place the
compactor identity only in the envelope. The package validates and renders all
files before its first atomic write. Empty raw input writes nothing; an empty
compact period still writes a typed Parquet file.

A compact period can also be written one row group a chunk, without holding
every row at once. `writeCompactLedgerFile` takes the inputs of a compact
`persistLedger` call, but its rows arrive as chunks: a month's rows for a year
pack, a day's for a month pack, a source file's for a day pack. The caller
chooses the chunks and the writer never does. Each non-empty chunk is validated
as `persistLedger` validates a compact row, folded into one SHA-256 that ends
equal to `digestRows` over every row, and built into one Arrow batch, so the
writer keeps Arrow batches and never a copy of the period's rows. One
parquet-wasm call writes the batches and
closes a row group after each (`setMaxRowGroupBytes(1)`, an engine behaviour a
test pins). The boundaries and per-group `date` statistics are those of
`render_grouped_period`, so a reader that filters on a date skips the other
chunks. An empty period is a typed file with every column and no row group. The
footer is the one `persistLedger` writes. The file is written beside its
target, read back one row group at a time (footer, group sizes, row count,
columns and digest) and renamed into place only when that agrees, so a refused
read-back leaves the old file.

A call is refused by name (`write-too-large`) before the engine runs out of
memory. wasm32 addresses 4 GiB and a write measured 2.0 to 2.2 times its Arrow
bytes, so a call is limited to 1.95 GB of Arrow data and, as an earlier and
coarser check, 104.8 million cells. Both limits are constants in
`parquet/wasm-write-limits.ts` beside their measurements, and a caller may only
lower them. A caller with a file-size line, such as a host's large-file warning,
passes `maxFileBytes`: a larger file is refused (`file-too-large`) before
anything is written, so an earlier file at that path survives. The Arrow
batches and the final write still grow with the rows of the whole period; what
one chunk holds does not. JavaScriptCore starts a
collection from how much the JS heap has grown and does not weigh decoded rows
or typed arrays, so the writer and its read-back collect garbage between
chunks. A pinned `nowMs` gives byte-identical files in two fresh processes. Two
writes in one process differ only in the order of the footer's keys, because
the engine builds them from a hash map whose seed advances with every map it
has built.

`serializeCompactIndex` and `parseCompactIndex` write and read a compact index.
Their native tests hold the byte shape and refusal behavior without a Python
renderer. `parseCompactIndex` refuses a version it does not read before it
reads anything else.

The same package exposes the bounded native day and Parquet readers. Day reads
prefer yearly, monthly and daily compact indexes before raw files, and verify
file identities and row digests. The published-row projection schema lives in
`packages/common-contracts`; its ledger projection lives with the reader.
This shared ownership does not change the stored row format.

The operator-ledger day reader admits one selected monthly or yearly compact
file once per bounded request, then filters its retained row identities to each
requested UTC day. Each day still goes through the ledger declaration's own
settlement, so coarsest-period precedence, dropped-cell and unreadable-preference
warnings, and `complete` keep the same meanings. The cache is request-scoped:
neither accepted rows nor a compact-file refusal survives into a later command.

For an ordinary paused or retired ledger, a raw write returns a structured
`ledger_write_skipped` warning and writes nothing. Raw writes from `migrate`,
`run-tasks` and `history` still run for maintenance; compact writes remain
available for stored rows. These rules apply at the TypeScript package
boundary; Python operator code has no separate write lifecycle.

From `packages/ledger-file-writer`, `bun run check` type-checks the package and
`bun run test` runs the TypeScript unit tests, including real WASM writes,
Arrow readback and interrupted-write behavior. The tests use bounded recorded
compatibility fixtures and validate the actual Parquet footer, typed schema,
stored rows, digest and identifiers without starting Python. CI runs these
package commands for code changes; its package step adds no Python install or
reader invocation. Python contract gates validate the native response contract
where a Python caller remains.

Public readers can reuse `describeObjectSchema` and `appendIdentityColumns`
to obtain the writer's declared stored columns, and `digestRows` to reproduce
its ordered-row commitment. `LogicalField` and `LogicalType` describe those
columns without exposing writer internals. These exports use the same existing
schema mapping and canonical serializer as writes; they introduce no new byte
format. The public-import integrity test reads an actual native Parquet file
and reproduces its footer digest. The bounded planner reader and its completion
proof limits are described in [feed-partitioning.md](../sources/feed-partitioning.md).

For a Python-owned row contract, `backend/tests/contracts/test_native_typescript_bindings.py`
holds the native projection equal to the Pydantic JSON Schema in field name,
order, logical type and nullability
([what holds the copy in step](schemas.md#python-owned-ledger-rows)).

**`readStoredLedgerFile` answers which validated rows one committed Parquet file holds, whatever layout it was written in.** It decodes the file by its own column names, proves the canonical row digest, recomputes `unit_id` and `file_id` from the envelope, checks that the path and envelope name the same tier, period and day, and returns every row beside its `RowIdentity`. A ledger declares its history once as a `LedgerAdmission` (`packages/ledger-file-writer/src/declare-ledger-admission.ts`): the current contract first, accepted older contracts, any retired-column migration, and whether a hybrid row keeps its recorded `version`. Unknown columns, invalid identity, unsafe numeric readings, planner files and unreadable containers are refused. Ledger-specific hooks retain the exact historical evidence the ledger needs; the host reader keeps every original cell and exposes normalization only as a separate view. Each refusal is one closed `StoredLedgerFileRefused.reason`, and none repeats fetched file text ([Guardrail #11](../../../CLAUDE.md)). Native tests cover admission and refusal with real Parquet bytes.

**`LEDGER_DECLARATIONS` answers, for every raw-and-compact ledger, what makes two rows one record, which one survives, how a year file is laid out and which contracts read it** (`packages/ledger-file-writer/src/declare-ledger-settlement.ts`). A declaration owns its key, settlement, historical admission, yearly layout and `dateless` flag. The registry is typed over the ledger names, so a missing or extra declaration is a type-check failure and a registry binding test holds the declared set to `config/ledgers.json`.

A door ledger settles by the standard rule. `keepLatestAttemptPerUnit` keeps, per `unit_id`, the rows of the last file holding the unit's highest attempt, then `firstWinsByKey` keeps the first row of each key, or `preferByKey` keeps the one a preference chooses. Ledger-specific declarations cover feed health, item health, holdout marks, story grouping, harvest receipts, run shards, story clusters and hosts. A settlement returns dropped-cell and unreadable-preference notices as structured values. The planner family settles by its own rule: no work-unit ranking, the earliest first sight of an address, and a conflicting duplicate refuses the period. Native tests exercise each strategy against in-memory rows.

**`maintainLedgerPeriod` answers, for one period the caller chose and the files the caller names, which compact file they pack to and which of them may then be deleted** (`packages/ledger-file-writer/src/maintenance/maintain-ledger-period.ts`). The caller passes the declaration, registry entry, period, named sources, compactor identity and existing staging folder. No folder is listed, globbed or walked ([Guardrail #12](../../../CLAUDE.md)). Each source is read through its admission. Named raw files are ordered by the envelope clock and file ID, capped for one pass, settled through the declaration, and grouped by `identity.covers`. `writeCompactLedgerFile` writes under the staging root; the caller moves it only after the result is accepted.

Each source's SHA-256 is recorded when it is first read, a second read of one path must give the same bytes, and every source is checked once more after the write, so a source that changed, vanished or stopped being a regular file is a refusal and `delete_paths` is returned only when all of them still match. A year file over GitHub's large-file line is refused as `file-too-large` before anything is replaced. That line, 50 MiB, is `GITHUB_LARGE_FILE_BYTES`, a protocol constant and not a knob; `maxYearFileBytes` can only lower it, and it applies to a year file only. `writeLimits` can only lower the writer's cell and Arrow-byte limits, for a caller with a smaller memory budget, and applies to a door ledger only.

The answer, `PeriodMaintenanceResult`, is an in-process TypeScript type between packages. It is not persisted and has no Python mirror. It reports `written`, `empty`, `verified`, `unchanged` or one closed refusal from `PERIOD_REFUSALS`. No refusal repeats file text. The maintainer never moves a source; the Gardener alone applies an accepted result.

Three kinds of ledger need more than the standard flow. Host files choose a historical layout from their rows and month footers in `src/host-layout.ts`; the two similarity-judge ledgers apply their own stored-row admission; planner ledgers use `packPlannerPeriod` and keep no generic row identity. Before a pack is accepted, the reader checks the staged bytes.

The Gardener chooses periods, keeps indexes, records lost or empty days, applies budgets and commits accepted maintenance results ([ledger-compaction.md](../publishing/ledger-compaction.md#a-day)). Native tests write, settle, pack and read real files, including list element layout and row-group boundaries.

## Planner files without generic identities

The registered planner ledgers use the TypeScript-owned `PlannerFileEnvelope`
and their own row schemas. Format-specific typed readers share the private I/O
decoder, and the Gardener and publication check route planner files to that
reader by registered family. No caller receives an optional generic identity
where its protocol requires one.

Planner payloads do not inherit generic row identity. TypeScript writers emit
the exact declared payload columns. The Gardener keeps a planner ledger's compact
indexes the same way as any ledger's, while the ledger writer validates and packs
planner rows and returns the verified file and the exact deletion paths. No
Python planner row model duplicates that format.

The minimal footer contains schema/envelope versions, registered ledger,
tier/period/coverage, file ID, canonical content digest and the actual writer
format/compression. Health also records its finalization time. Standard Arrow
container schema metadata is not a planner audit field. No planner footer or
row restores `unit_id`, Git SHA or a hidden generic writer tree.

The row's declared identity settles copies. Discovery keeps global minimum
first sight by URL key. Other planner facts keep their explicit execution,
attempt and ledger-specific key. Late raw facts remain visible beside compact
planner coverage. Counts from distinct real attempts survive; duplicate
storage copies and captured rolling reliability are not summed twice.

These rules apply only to the planner family. The two-identifier protocol,
generic identity columns and highest-attempt settlement below remain unchanged
for every other family. A caller that requires an original file envelope
must verify its type rather than assume a planner file has generic identity.
See [the field reference](../../reference/feed-planner-ledgers.md) for the
planner rows, artifact and explicit completion rules.

The selected text artifact is not a ledger, and nothing stores a projection of
it: the digest workers read it directly from the workflow artifact. The old
`counterfactual-scores` ledger remains registered for historical and compact
reads; the current planner writes no new rows to it.

## The two identifiers

**A generic-envelope file carries two identifiers, because it answers two questions.**

| | `unit_id` | `file_id`, the filename |
| --- | --- | --- |
| Answers | which work unit | which file |
| Kind | version 5 UUID, no clock | version 8 UUID, clock first |
| Seeded from | ledger, covers, run, job, shard, producer | the write clock in epoch milliseconds, then a hash of `unit_id`, attempt and that clock |
| Same across two attempts | yes | no |

**A union over any set of files keeps, for each `unit_id`, the rows of one file: the last file holding its highest `attempt`.** GitHub re-runs a failed job into the original run id, so the re-run's files share their `unit_id` with the first attempt's and the first attempt drops out. A re-run replaces its attempt rather than adding to it, and one attempt that wrote a unit twice is its later write. `attempt` is only in `file_id` and `producer` only in `unit_id`; put `attempt` into `unit_id` and both attempts would survive the union. Within one millisecond the order of two `file_id`s is arbitrary.

**The union reads `attempt` and `unit_id` from each row's own cells, not from the file's envelope**, because a compact file holds rows of many units and many attempts under one envelope. So the door refuses a row whose own `attempt` or `unit_id` is not its writer's: the union would keep or drop it for a try that never wrote it.

**A file keeps the name it was written under.** The door mints `file_id` once, as it writes the file, and a push that is tried again stages that same file under that same name. So the Gardener knows a try landed when `main` already holds every file it wrote, byte for byte, and none it deleted. Other bytes at its record's path are two writers on one name, which stops the shard and is never tried again ([Landing the commit](../publishing/idhazh-gardener.md#landing-the-commit)).

## Reading a raw ledger

`readPrivateRawDay` is the bounded raw-day reader. It takes a named registration and UTC day, opens only that day's configured files, verifies each envelope and row, and returns one admitted file at a time. `readStoredLedgerFile` verifies a named committed file and returns its validated rows plus identity. `LEDGER_DECLARATIONS` supplies the settlement rule; readers never infer one from the caller's row shape.

`run-shards` alone retains the original envelope's `written_at_ms` and `file_id`
on each stored row as `RunShardsProvenance`. Its latest numeric correction wins
by that order; a later null cannot erase a count. Daily and reopened-month
packing retain the original order, not the packing clock. This ledger-specific
rule does not change how any other ledger settles. Missing count provenance is
a named read refusal.

**The first row of a key wins unless the declaration names a preference.** A retry first ranks each work unit by `attempt`, then the declaration settles the business key. Rows are kept or dropped whole, and dropped cells are reported. A compaction never silently skips an unreadable source; it returns a closed refusal, and the caller decides whether that source can be set aside.

## What an index entry says

`state/compact/<folders>/index/<period>.json` is a `CompactIndex`, declared in `backend/idhazh/contracts/ledger_index.py`. `entries` lists live files and `coverage` records periods without files. Each list is ordered by what the record covers, and a period cannot be in both. On a yearly index, the optional `expired_through` records the newest deleted UTC year; neither list can contain a year at or before it. The compaction works out where its next pass starts from the newest records across both lists and this expiry mark ([ledger-compaction.md](../publishing/ledger-compaction.md#yearly-expiry)).

| Field | What it says |
| --- | --- |
| `covers` | The UTC day, month or year the entry is for, at the index's own period |
| `rows`, `bytes` | How many rows the file holds and its size. Only file entries carry these values; the size lets readers estimate downloads and check the fetched file |
| `file_sha256` | Optional digest of the exact Parquet bytes; never present on a coverage record |
| `state` | `packed`: the period's rows are in its file. `empty`: the period held no row, so no file was written. `lost`: the day's rows could not be recovered, so it has no file and no record. Only a daily entry is `lost`; a month or a year lists the days it lost in `lost_days` |
| `lost_days` | The UTC days inside a monthly or yearly entry whose rows were recorded lost, ascending. Always empty on a daily entry, where a lost day is a `lost` entry of its own |
| `set_aside` | How many files were moved aside unread while the period was packed. The period's file holds every other row |

**An empty or a lost period is recorded coverage, not a missing period.** A reader tells a quiet day (`empty`, or `rows: 0`) from a day whose data was lost (`lost`, or listed in its month's or year's `lost_days`). A date within the covered span that neither list names is a hole and a [fault](../publishing/ledger-compaction.md#the-three-indexes-and-a-file-that-is-missing). The [ledger lifecycle](ledger-lifecycle.md) describes how these records change.

**An index always has both lists, even when empty.** An omitted file state means `packed`; a real zero-row file stays in `entries` with its byte size. `lost` is daily-only, and only a month or year can list its own `lost_days`.

**Current readers accept the current index format only.** All retained indexes were converted without changing Parquet or retention. To replay an older Git snapshot, use the code and indexes from that snapshot together. Do not restore a pre-conversion index by itself into a current ledger.

**A rewrite of an entry changes only what it measured again.** When the named prune rebuilds a file without the days it takes ([retention.md](../publishing/retention.md#a-named-prune-one-ledger-one-range-of-days)), the file's entry takes the new `rows`, `bytes` and `file_sha256` and keeps its `state`, `lost_days` and `set_aside` as they were, so a prune never erases the record of a gap.

## Reading a whole ledger

**A ledger the compaction tends is read from one source for each requested day.** `readLedgerDay` asks the three compact indexes in precedence order - year, month, day - and falls back to raw files only when no index covers that day. The raw files of a day a compact index names are a re-run waiting for the next compaction and are not double-read. A fixed-name command selects the ledger and UTC days before opening any data file.

**`load_days` settles each day on its own.** So a key that carries no date - the eval ledger's - is settled within a day and never across days; only a whole-ledger read keeps one row across every day. Data explorer queries that want the newest holdout mark for a pair across several days must choose it in the query.

**A hole is served and reported.** From the first day the compact periods cover to the newest day they reach, every day must be named. A day that is not is a hole: its rows went somewhere no reader finds them. It is logged by name, and any raw files it still has are read. An index this build cannot read is read as absent, with a warning, so the reader serves the raw files it can still find rather than nothing.

**Coverage serves its days without a file.** The reader does not fetch a file for an `empty` period or a `lost` day. It warns by name for lost dates.

Python operator reads use `native_ledger.load_days` with a named list. The adapter sends one bounded request to
`backend/digest-publication/src/read-operator-ledger-command.ts`; it never
implements a second Parquet reader or whole-history walk.

## The envelope inside the file

**A filename carries identity, never meaning.** What a file holds is written inside it, as `FileEnvelope` (`backend/idhazh/contracts/file_envelope.py`): the parquet footer's key-value metadata, or the first line of a JSON-lines file. Every value is a string, `attempt` and `shard` are zero-padded to two digits, and `period` and `built_from` are absent on a raw file. `row_count` is not a key: the parquet footer carries it already.

**The envelope refuses a key it does not declare**, and it looks for one before it looks for a missing key. So a file that still carries a retired key is refused by that key's name, and never read as a file that is only missing a key.

**A key is also a column only when a query filters or groups on it.** Row-group statistics let a reader skip a whole file on such a column without decompressing it. Measured 2026-09-24: a column that never varies costs about 250 bytes whatever the row count, so the eight identity columns cost about 2,000 bytes - 26 percent of a 3-row raw file, 6 percent of a 420-row month file. The columns are the row's own `version`, then `ledger`, `covers`, `run_id`, `attempt`, `job`, `shard` and `unit_id`. **A contract field of the same name as one of them is that column instead**, so a row's own value is never overwritten, and the envelope still carries the writer's. Four contracts declare such a field: `HostFingerprintRow` its `run_id`, `job` and `shard`, and `VisualPruneRow`, `EvalRow` and `ItemHealthRow` their `run_id`. **A field that would mean something else under one of those names was renamed before its ledger moved.** The union ranks on each row's `attempt` cell, so `EvalRow`'s own attempt - which try at the summary produced the text - is `summary_attempt`. The envelope's `job` and `shard` name the writer, and assemble files census rows for items it did not run, so the machine that took an item's readings is `ItemHealthRow`'s `machine_job` and `machine_shard`. A payload written under an old name still reads, through each model's before-validator.

**Raw row identity follows the stored ledger, not the requested projection.**
In the shared TypeScript Parquet and legacy JSON-lines readers, `item-health`,
`summary-quality-evals` and `run-shards` store the source run in the row's
`run_id`, which can differ from the file writer's run. Other ledgers read
through this boundary require the raw row's `run_id` to match the writer's.
Both readers still verify the content digest and the writer-derived file and
unit IDs. Every raw row must match the envelope's `ledger`, `covers`, `attempt`,
`job`, `pipeline_name`, `task_name`, `shard` and `unit_id`.

`content_sha256` is taken over the rows as canonical JSON lines whatever the container, so a copy can be proven a copy after a rename.

## Current Parquet and historical JSON lines

| | parquet | JSON lines |
| --- | --- | --- |
| Written by | `packages/ledger-file-writer` | Historical files only; retained provenance remains readable |
| Envelope | the footer's key-value metadata | line one, an object of strings |
| Compression | `ledger.compression_raw` (snappy) or `ledger.compression_compact` (zstd) | `none` - it is plain text |
| For | every ledger by default | a payload a person reads in a pull request |

All current production writes are typed Parquet. The format-specific native
reader still admits historical JSON lines only through the finite writer and
container pairs declared by the envelope contract.

The `ledger` block of `config/idhazh.json` owns file formats, compression,
browser and live-source addresses, the live tail window, the native process
bound and the extension origin. `native_ledger_timeout_seconds` bounds one
retained Python hand tool's native reader process; a timeout refuses that read
rather than returning a partial result. `engine_extension_repository` names
where the query engine downloads its add-ons
([the panel reader](../publishing/how-the-query-door-answers-a-panel.md)).
The compact compression trade-off is measured in
[what a parquet file costs](../../reference/benchmarks/what-a-parquet-file-costs.md).

### The column types

`packages/ledger-file-writer/src/row-schema.ts` derives one Arrow field tree from
the Zod JSON Schema. Python-owned rows are bound to their Pydantic schema in
`test_native_typescript_bindings.py`; the reader never infers a type from the
first row's nullability.

| Python annotation | Column type | Nullable |
| --- | --- | --- |
| `str`, and every constrained string alias in `contracts/base.py` | string | no |
| `uuid.UUID`, including a nested completion file identity | string in JSON UUID form | as annotated |
| `int` | int64 | no |
| `float` | float64 | no |
| `bool` | bool | no |
| any of those `\| None` | the same | yes |
| a `StrEnum` | string, never a dictionary column | as annotated |
| an `IntEnum` | int64 | as annotated |
| `tuple[str, ...]`, of `str` or any alias or `StrEnum` | list of string | as annotated |
| a `Literal[...]` whose every choice is a plain `str` | string | as annotated |
| a `Literal[...]` whose every choice is a plain `int` | int64 | as annotated |
| anything else | a `TypeError` naming the field | - |

A UUID keeps the string that `model_dump(mode="json")` produces. Pydantic
validates the UUID and any required version when reading it back; the Arrow
column does not replace contract validation.

A date stays a string: it is a stamp a person reads in a diff and in a path, and a second type would be a second spelling of one value. The tuple row is there for `FeedRetirementRow`, whose evidence is a tuple of run ids and a tuple of dates. An `IntEnum` - `ItemHealthRow`'s `tier` is one - stays its number, the value its JSON form already carries, so a query filters on the number a person reads in the contract. A fixed choice, such as the judge's model name, is stored as its value. A choice set that mixes types, or holds a `bool`, `None` or an enum member, is refused by name: its column would not say what it holds.

## Swapping the engine

The Parquet boundary is `packages/ledger-file-writer/src/parquet/wasm-serializer.ts`,
with Apache Arrow table construction in `parquet/arrow-builder.ts` and decoding
in `read-parquet.ts`. A replacement must preserve footer keys, logical field
types, canonical row digest, atomic write behavior and historical file reads.
The package's real-file tests and the publication field gate are the binding
checks; `pyproject.toml` bans a Python Parquet engine from re-entering.

**A footer records its engine's version, so two engines never promise identical
bytes.** Receipt and read-back checks prove the content digest and identity,
not byte equality to another implementation.

## The ledgers on the door

Every ledger whose rows a later run settles files through the door. The table says who writes each one, who reads it, and which day a row is filed under. What a new ledger owes before its first row is in [ledger-registry.md](ledger-registry.md#onboarding-and-offboarding).

| Ledger | Writer now | Reader now | Files under |
| --- | --- | --- | --- |
| feed retirements | none now; the rows already filed stay readable | native historical reader and Data explorer | the day each address was retired, because the row has no `date` field |
| visual cleanup record | the gardener's `visual-prune` task, through `persistLedger` in `@idhazh/ledger-file-writer` | Data explorer, for its selected period | the day its `date` names |
| item-health, the census | Digest Record files completed shard receipts. Digest Publisher files the day's settlement. Both use `@idhazh/ledger-file-writer`. | the Console and Digest Publisher for named days; Python operator tools through `native_ledger.load_days` | the day its `date` names |
| summary-quality-evals, the eval ledger | Digest Record and Digest Publisher use the same ledger writer as item-health. A read keeps one row per measurement a day ([evaluation.md](../../concepts/evaluation.md#the-ledger)). | the same two | the day its `date` names |
| host-fingerprint, the machine record | Host Fingerprints files the runner's hardware once under the original `telemetry.silicon` producer identity. | the capture caller and the ledger packer | the day its `date` names |
| counterfactual scores | none now; the rows already filed stay readable | Data explorer, for its selected period | the day its `date` names |
| seen addresses | none now; the rows already filed stay readable | Data explorer, for its selected period | the run's digest date, because the row has no `date` field |
| published items | Digest Publisher, through `@idhazh/ledger-file-writer` | the planner, for the `collect.published_window_days` days it screens against, and story clustering over its own window | the digest day it is given, because the row has no `date` field |
| feed health | none now; the rows already filed stay readable | the Digest Publisher's console band through `console-band-read-feed-history.ts`; and the Voices page through `feedHealthRows` in `frontend/src/lib/server/ledger-rows.ts` | the day its `date` names |
| council run records | the TypeScript collector's `settle-council-day.ts` in the `save_council_results` job | the Records explorer, through the ledger door | the judged day its `date` names |
| holdout marks | `services/content-similarity-judge/src/build-holdout-sheet-cli.ts --harvest`, a person's command, through `@idhazh/ledger-file-writer` with job `operator` | Data explorer, for its selected period | the day the marks were made, because the row has no `date` field |
| story-clusters | Digest Assembly commits the [cluster observation](ledger-registry.md#cluster-observations) with the digest | Assembly for accepted UUIDs; Summaries and Data explorer through the browser query door | the UTC digest date |
| similarity judge's pair verdicts | `file-similarity-pairs.ts` in the TypeScript collector, under the Council writer identity | the pinned day reader used by Similarity planning and settlement, and the shared ledger reader used by independent threshold replay | the judged day its `date` names |
| similarity judge's threshold history | `settle-similarity.ts` in the TypeScript collector after pair verdicts, under the same identity | the pinned day reader used by Similarity planning and settlement, and the shared ledger reader used by independent threshold replay | the judged day its `date` names |
| topic quality | the `record` job of the Track topics workflow, through `persistLedger` in `@idhazh/ledger-file-writer`; one row per run | the run's report, for the newest `trend_days` days; Data explorer | the day its `date` names |

Each writer names the commit its run checked out. Digest Record and Digest
Publisher bind that revision at trusted startup, a scheduled Gardener shard reads
`GITHUB_SHA`, and a Gardener hand run takes `--git-sha`. Python hand tools reach
these ledgers only through the bounded native command adapter.

The [Council collector](../publishing/llm-council.md#units-judge-and-only-the-collecting-job-writes)
records the selected commit, workflow attempt, job name and Council run in the
file envelope. The row names the judged date, tenant, step and part. A retry's
later attempt wins when the reader settles rows by `unit_id`. Each tenant names
its own producer but retains the same run, attempt and commit.

**Some raw files name `migrate` as their job.** One-shot programs copied the committed files of earlier layouts onto the door, read every row back before they deleted the old file, and named themselves that way. `ServerJob` keeps `migrate` so a reader can still name those files' writer. Each program was deleted once it had nothing left to move; git history holds them.

**The eval ledger moved as `scores` and was renamed `summary-quality-evals` afterwards** ([ledger-registry.md](ledger-registry.md#design-rationale)). The one-shot migration moved `state/raw/scores/`, `state/compact/scores/` and `state/score-index/` to their new names. It read every old file, wrote every new one, read each back through this build's own readers, and only then deleted the old files. It proved that ledger rows, settled days and recorded measurements stayed equal. The migration is complete, and its utility and tests were removed on 2026-10-02.

**Git moves a file added under an old folder into the new one.** A merge or a rebase that meets the rename treats the folder as renamed, so a file another branch added under `state/raw/scores/` lands under `state/raw/summary-quality-evals/` still naming the old ledger, marked as a conflict. A person merging `main` into a branch that predates the rename runs `git -c merge.directoryRenames=false merge`, which leaves the file where it was filed for the program to move; a file merged any other way is found by its envelope and rewritten where it lies. The pipeline's commit step cannot do either: a run that started before the rename and pushes after it stops at that conflict, because the moved path is not one its own name lets it keep, so nothing it wrote lands. That is why the rename merges while no run is queued or running.

## What it costs to install

**The TypeScript writer's measured cost (2026-10-21) is local, not a GitHub runner estimate.** Apache Arrow 21.2.0 builds typed tables, `parquet-wasm` 0.9.0 writes Parquet, and Zod 4.6.7 validates rows; their beneficiary is every TypeScript ledger producer. The installed package-file bytes in this checkout's production dependency trees total 37,396,601 bytes (35.66 MiB), including the local contracts source, its separately installed Zod, and Apache Arrow's Node type dependency. On Bun 1.3.13, Windows x64, with a 12th Gen Intel Core i7-1265U (10 cores, 12 logical processors, 31.8 GiB memory), one registered one-row raw write with Snappy compression took 426.52 ms with a cold WASM start and 47.15 ms and 41.90 ms on the next two writes. The loaded WASM memory buffer was 3,407,872 bytes (3.25 MiB). These measurements describe this local machine only.

The Python base install no longer includes a Parquet engine. Its retained hand
tools start the native reader as an explicit subprocess only when an operation
asks for ledger rows.

## Design rationale

**Parquet I/O stays in one native package.** The retired Python engine no longer
creates a second physical writer or read-side migration path. Historical files
remain data under finite envelope and admission contracts; they are not a reason
to retain a second implementation.

**The chunked compact writer writes its whole table in one call, not as a stream.** `transformParquetStream` takes batches one at a time and would keep one chunk resident, but the footer's key-value metadata, which carries the content digest, is fixed in the writer properties before the first row group is written. Streaming therefore needs the digest first: a second pass over every source row, or a patch of the digest in the finished footer. Neither is built. The one-call write keeps memory proportional to the period's Arrow data and refuses a period past wasm32's 4 GiB; a ledger whose year of Arrow data passes that limit is the case that needs the streaming design.

**The state root is an argument, not a module global.** Every ledger verb already takes one, so a trial run and the test suite point it where they write. A door that wrote relative to the working directory would write the real tree from a test, and a second global root would be a second redirect to keep in step.

**A JSON-lines file records `none` for compression.** The key says what was done to the file, never what the config asked for; a reader that picked a decompressor from a false value would fail on every JSON file.

**The door ships before any committed byte moves.** Moving a ledger's committed data is one-way, and keeping it out of the change that lays the door lets either be reverted alone.

**2026-09-28: the union ranks on each row, and a compact file keeps each row's writer.** A compact file holds many work units under one envelope, so ranking on the file's `attempt` would rank the compaction rather than the writers. Each row keeps the identity cells its raw file gave it, the work-unit rule in `settle/settle-units-then-key.ts` reads them, and `LEDGER_DECLARATIONS` binds that rule to each ledger's business key. The door refuses a row whose own cells contradict its writer's. The file-level pick it replaced is gone, so a raw union and a compact rebuild cannot disagree (Fowler).

**2026-12-21: a planner ledger declares its settlement apart from a door ledger's.** One strategy type over `StoredLedgerRow` would have served all 32 ledgers only if a planner row carried a `RowIdentity`, and a planner file has no unit, attempt or writer to make one from. Inventing those cells would persist a shape nobody declared, and the work-unit ranking would then drop an attempt the planner keeps on purpose. So a declaration is one of two kinds, `door` or `planner`, and the maintainer reads which. The cost is one branch in the maintainer where a uniform call would have been none.

**2026-12-22: the period maintainer takes named paths and never lists a folder.** The Gardener names every path from its commit listing, and the maintainer reads exactly those. A maintainer that listed a folder would read whatever a run left there, and would cost more with every month the ledger holds ([Guardrail #12](../../../CLAUDE.md)). The price is that the caller supplies the listing: a source it forgets is not absorbed, so `delete_paths` is only ever a subset of what the caller named, and an unnamed file at the target is refused rather than overwritten.

**2026-12-25: a native day read caches only files the request selects.** Reusing
one admitted compact file removes repeated decoding and settlement admission for
days from the same month or year. The request still filters and settles each day
independently. Caching by compact period, not by answer row, preserves lost-day,
coarsest-period and declaration-owned settlement behavior without retaining
repository data across commands.

**2026-12-25: the native process wait is an operator knob, not an indefinite
read.** A hand tool can run on hardware slower than the machine that measured one
ledger, so a fixed source limit would be brittle. The configured wait can change
without a code edit, but expiry still refuses the read rather than claiming a
partial result.

**2026-12-22: an unreadable source is a refusal, and setting it aside is the caller's decision.** The Gardener moves a file its reader refuses to a set-aside folder and packs the rest; the maintainer only refuses it. Moving a committed file changes what a commit holds, which the orchestrator owns, and a maintainer that moved it inside a pack would hide the move from the commit it belongs to. The cost is one more call after a bad file: the caller names the sources again without it.

**2026-12-22: a host layout reaches the unchanged writer as a contract, so the writer knows nothing about hosts.** The writer holds every row to one contract. A host file's columns depend on the rows it holds, so the maintainer reads a host period whole, chooses the layout, and builds a contract with every column of that layout, padding a nullable cell and refusing a cell the layout lacks. The cost is that a host period is read whole before it is written; the committed host year is 2,347 rows, so it is small. A second ledger whose layout depends on its rows would use the same `unionLayout` hook, not a branch in the writer.

**2026-12-22: a stored judge row passes through the judge's own admission, not its row schema.** The two judge ledgers admit stored feedback with the file's original date, run and attempt. A row-schema-only repack would refuse historical invalid feedback or accept a chat verdict with fields the stored admission forbids. `LedgerAdmission` carries an optional `admitRow(cells, identity)` instead of a judge branch in the generic reader.

**2026-12-22: a year pack's memory grows with the writer's Arrow batches, not with the rows of its months.** The chunk stream holds one chunk's rows at a time, and the writer keeps the Arrow batches of the chunks it was given. Measured on `item-health` (151 columns; the process starts at about 385 MB) by packing month files as a year and reading the process's peak resident memory, with a throwaway script that is not kept: one real month of 14,990 rows peaked at 2,162 MB and three real months of 32,850 rows (119% more rows) at 2,249 MB, 4% higher, where reading the same three months and holding every row, without writing, peaked at 2,342 MB. With months of 4,000 rows, one month peaked at 849 MB and eight at 1,030 MB, about 26 MB for each added month, against about 99 MB for each when every row is held. The high-water mark of a pack is therefore the decode of its largest file, about 2 GB for a 15,000-row month, because `readStoredLedgerFile` materialises a file whole; reading by row group would lower it and is not built. A 12-month year of such months is estimated at about 3.2 GB (one such month at 2,162 MB plus 11 months at the 97 MB implied by 26 MB per 4,000 rows), against the 16 GB runner.

Trial traces use `state/raw/traces/pipeline-tests/<case>/<YYYY>/<MM>/<DD>/` but remain JSONL spans, not ledger-door files. Their declared case folders have a separate 90-day, report-only retention task; production traces stay at `state/traces/` with a 7-day task. Neither task owns a folder inside the other's claim, and the trial trace folders sit beside the compacting ledger folders under `state/raw/pipeline-tests/`.

**2026-10-21: the native ledger package uses native tests.** Its developer
lifecycle and CI do not execute Python. Real WASM writes are checked through
`parquet-wasm` and Apache Arrow against bounded compatibility fixtures.
TypeScript is the write and read authority; Python only validates the bounded
response from the native operator command.

**2026-10-26: A checkpoint names evidence by file name, never by a local path.** An evidence reference is the file a check read. A path on one person's machine names that person, so the store refuses an absolute reference on save (`backend/idhazh/story_dataset/portable_evidence.py`). Free text follows the same rule: a local file keeps its name, and a folder-only path becomes `<local folder>`. A one-off re-key applied this to the retained checkpoints, recomputing every identity that depends on the change and restoring the result through the same reference checks a normal load runs.

## See also

- [ledger-registry.md](ledger-registry.md) - the registry, the lifecycle statuses and the check every writer asks.
- [ledger-lifecycle.md](ledger-lifecycle.md) - which entries each stage of a ledger's life leaves in its indexes.
- [state-ledgers.md](state-ledgers.md) - what each ledger answers, and why it files at the grain it does.
- [schemas.md](schemas.md) - how a contract is declared, versioned and read back.
- [../../concepts/telemetry-intent.md](../../concepts/telemetry-intent.md) - why `state/` moves to parquet under two roots.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #3, Guardrail #8, Guardrail #11, sections 2 and 10.
