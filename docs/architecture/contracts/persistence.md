# The Ledger Door: Parquet and JSON Lines Under state/raw and state/compact

**Last Updated**: 2026-12-25

How a contract payload reaches disk under `state/raw/` and `state/compact/`, how it comes back, and how the parquet engine is swapped. The Python door is `backend/idhazh/ledger/persist.py`, with two calls, `ledger.persist` and `ledger.load`; production producers write through the TypeScript writer in `packages/ledger-file-writer`. The registry and the lifecycle statuses are [ledger-registry.md](ledger-registry.md), what each ledger answers is [state-ledgers.md](state-ledgers.md), and the shape of a contract is [schemas.md](schemas.md).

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

In Python, only six builders in `backend/idhazh/ledger/paths.py` spell these paths: `raw_root`, `raw_day_folder` and `compact_root` for the folders, and `raw_path`, `compact_path` and `compact_index_path` for the files. `compact_root` and `compact_index_path` share one spelling of a ledger's compact folder. `raw_day_folder` and `raw_path` are built from `raw_root`, and `compact_path` from `compact_root`, so the folder a reader walks and the file a writer puts in it cannot disagree. Each takes the state root first, the way every ledger builder does, so a trial run and the test suite write where they point it. **Each refuses a path whose first folder under the state root is neither `raw` nor `compact`**, checked on the resolved path so `raw/../scores` is refused too - a third root is a `ValueError` naming the path and the rule, never a folder somebody forgot. The gardener's `trials` task reads only the trace folders its declaration names, and a compaction bounds what sits in the two roots.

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

```python
persist(state_dir, rows, *, ledger, covers, identity, fmt=None) -> list[Path]
persist_period(state_dir, rows, *, model, ledger, period, covers, identity,
               built_from) -> Path
render_period(...) -> PeriodFile      # the same file, built and written nowhere
render_grouped_period(state_dir, groups, ...) -> PeriodFile   # one row group a group
load(paths, *, model) -> list[rows]
load_stored(paths, *, model) -> list[StoredRow]
read_envelope(path) -> FileEnvelope
```

A producer hands over its rows, the ledger, the period and its writer identity. The door mints the two identifiers, builds the path, assembles the envelope, renders the file and writes it with `atomic_write.write_atomic_bytes` - a temp file in the destination's folder, written whole, then moved onto the target, so a half-written file is never visible under its own name. **A producer never builds a path, never invents a filename and never assembles an envelope**, so moving the next ledger to the door is a change of call site rather than of design. `identity.producer` is the one field a call site must get right: it keeps two producers of one ledger in one job apart.

| Argument | What it means |
| --- | --- |
| `state_dir` | the state root the caller passes |
| `covers` | the day a row with no `date` field is filed under - every other row goes under the day its own `date` names, so a call holding three days writes three files |
| `fmt` | `None` means `config/idhazh.json`'s `ledger.format`, and nothing else |

The paths come back ascending by the day each file covers, never by path string. An empty call writes nothing and returns an empty list. Every file is built before the first is written, so a row refused on its third day leaves no file for the first two.

**`persist` writes raw files only; a compact file is written through `persist_period` in Python, or `writeCompactLedgerFile` in TypeScript.** The Gardener's compaction uses the TypeScript writer, through [`maintainLedgerPeriod`](#the-door). Its rows come from stored files and each keeps the identity cells its raw file gave it - `ledger`, `covers`, `run_id`, `attempt`, `job`, `shard` and `unit_id`, declared once as `RowIdentity` in `backend/idhazh/contracts/file_envelope.py`. So a compact file says which writer first filed each row, never that the compaction did, and a re-run's second attempt can still replace its first after the day was compacted. The compaction's own identity goes in the envelope, which says who wrote the file. `covers` is the one period the file covers - `YYYY-MM-DD` for daily, `YYYY-MM` for monthly, `YYYY` for yearly - and a row filed outside it, or into another ledger, is refused, because a compact write replaces the whole period and a stray would overwrite a finished one. `model` is passed rather than read off a row, so a period that held nothing is still a file with every column, and `built_from` records how many files were read to make it. `render_period` builds the same file and writes nothing. **`render_grouped_period` builds one from groups of rows, held one group at a time**, and in parquet each group that holds a row is one row group. It adds the envelope to the footer after the last row group, because only then is the digest known, so `load` reads a parquet envelope from the file's key-value metadata, where every writer puts it. The Gardener's TypeScript compaction packs a door ledger's year the same way, one row group a month, so a reader that filters on a date can skip the other months. The hand prune, `prune-ledger-days`, rebuilds a year file the same way when it takes days out of one.

**A raw write into a paused or retired family writes nothing**, returns an empty list and logs one warning, through `ledger.accepts_new_rows` ([ledger-registry.md](ledger-registry.md)), unless it is a paused council trial writing under its own root. A `persist_period` write is never skipped, because it files rows again that were already recorded. The TypeScript writer also lets raw writes from `migrate`, `run-tasks` and `history` through.

**`load` is the inverse of `persist` and nothing else.** It reads each file's container from the file's own first bytes, never from its suffix, and validates the envelope against finite provenance pairs. Production writes come from the TypeScript writer (`idhazh_typescript.ledger.parquet`); the Python door writes `idhazh.ledger.parquet` or `idhazh.ledger.json_lines`. Historical corrected raw `host-fingerprint` files from `telemetry.silicon` retain their original provenance and remain readable; removing a collector does not rewrite stored bytes. It refuses a mismatched container/writer pair and a file written under a newer shape than this build declares. `load_stored` is the same read with identity cells retained. Host history has its original canonical digest and row identity checked before finite legacy normalization. Neither read removes duplicates.

The production judge contract bridge is
`backend/idhazh/ledger/judge_contract.py`. `describe_ledger` obtains native
JSON Schema, ordered scalar columns, envelope-version-specific identity
columns and settle keys for exactly `pair-verdicts` and `threshold-history`.
`admit_rows` sends one bounded batch of contract cells and original
date/run/attempt contexts to a fixed Bun command on stdin. The native
declarations live in `packages/common-contracts/src/similarity-judge/`;
`packages/ledger-file-writer/src/judge-ledger-contract-cli.ts` only describes
and validates, never renders files. Diagnostic JSON remains unchanged text.
Python restores declared floating-point scalar types after the JSON handoff,
so its canonical digest does not mistake `1.0` for an integer.

The registered door routes exactly these two ledgers through the bridge.
`door_contract` returns their native declaration, not a Python row model;
`load_registered_stored` returns validated dictionaries beside the original
`RowIdentity`. Python raw writes are refused; the
TypeScript service writer writes them, and the Gardener compacts them in
TypeScript.
`judge_storage.py` verifies the original full-row digest and file and row
identities before removing only identity cells and asking for native admission.
The single physical `run_id` cell belongs to the row contract; the envelope
retains the filing writer's run. Draw admission uses the physical row's date,
run and attempt rather than replacing them with the compactor's identity.
Admission removes only the named retired threshold columns, never arbitrary
unknown keys. Stored invalid or future feedback warns and becomes null;
new feedback writes remain strict. Draw evidence must match the original
date, run and attempt. `holdout-pairs` remains on its existing route.
Native Council and publication readers use the same declarations and historical
admission. There are no Python row mirrors or hand-kept publication projections
for these two ledgers. Their native contract tests retain historical admission
and refusal coverage; Python integration tests retain physical integrity,
settlement and lifecycle coverage.

The envelope stamped `2026-10-20` also accepts
`idhazh_typescript.ledger.parquet` as writer provenance. It is valid only for
Parquet, not JSON lines, and cannot claim an earlier envelope stamp.
The footer key set and identity encodings are unchanged; historical Python
envelopes and the finite legacy host provenance remain readable.
`backend/tests/ledger/test_typescript_writer.py` checks footer reconstruction,
older-envelope reads and Python ledger readback with this provenance.
Its bytes come from PyArrow: this establishes reader support, not compatibility
of the TypeScript Parquet engine, which
`backend/tests/ledger/test_period_maintainer_typescript.py` covers by reading a
TypeScript-packed file back in Python.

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
The text is byte-identical to `CompactIndex.to_json()` for the same index, which
`backend/tests/ledger/test_chunked_compact_writer_typescript.py` holds, so a
pass that changes no entry rewrites no index. `parseCompactIndex` refuses a
version it does not read before it reads anything else.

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
boundary and do not alter Python's writer lifecycle.

From `packages/ledger-file-writer`, `bun run check` type-checks the package and
`bun run test` runs the TypeScript unit tests, including real WASM writes,
Arrow readback and interrupted-write behavior. The tests use bounded recorded
compatibility fixtures and validate the actual Parquet footer, typed schema,
stored rows, digest and identifiers without starting Python. CI runs these
package commands for code changes; its package step adds no Python install or
reader invocation. Existing repository Python CI gates remain unchanged. This
package check does not claim that a Python process read the newly written
files.

Public readers can reuse `describeObjectSchema` and `appendIdentityColumns`
to obtain the writer's declared stored columns, and `digestRows` to reproduce
its ordered-row commitment. `LogicalField` and `LogicalType` describe those
columns without exposing writer internals. These exports use the same existing
schema mapping and canonical serializer as writes; they introduce no new byte
format. The public-import integrity test reads an actual native Parquet file
and reproduces its footer digest. The bounded planner reader and its completion
proof limits are described in [feed-partitioning.md](../sources/feed-partitioning.md).

For a ledger whose row Python owns, the columns those two exports derive from
its TypeScript copy are held equal to the Python door's `file_columns`, in name,
order, logical type and nullability, by
`backend/tests/ledger/test_ledger_column_parity.py`
([what holds the copy in step](schemas.md#python-owned-ledger-rows)).

**`readStoredLedgerFile` answers which validated rows one committed file holds, whatever layout it was written in.** It decodes the file by its own column names, proves the canonical row digest, recomputes `unit_id` and `file_id` from the envelope, checks that the path and the envelope name the same tier, period and day, and returns every row beside its `RowIdentity`. A ledger declares what its history means once, as a `LedgerAdmission` (`packages/ledger-file-writer/src/declare-ledger-admission.ts`): the current contract first and then every accepted older one, an optional by-name migration that lists the retired columns it renames or drops, and whether a hybrid row keeps its recorded `version`. A compact file is stamped with the build's schema version while each row keeps the version it was written under, so a hybrid row is an older `version` cell beside a newer file stamp, and the reader returns it unchanged. A column that is not an identity cell, not declared by a contract and not named by the migration is refused, so a rewrite never drops a cell silently. A file is also refused for a row identity or raw writer that disagrees with the envelope, an integer past 2^53 - 1 or a non-finite float (a digest cannot reproduce them), a JSON-lines container, and a planner ledger. A ledger may add rules of its own, so that this reader refuses the files Python's readers refuse. `rowBelongs` refuses a file with a row that does not fit its own identity cells or envelope: a judge or host row dated for another day, or a story-clusters row dated for another day or, in a raw file, naming another commit than its writer's. `fileBelongs` refuses a whole file: a story-clusters file under a row schema stamp the ledger does not read, an empty one, or a raw one with more than one row. `cellsComplete` refuses a row whose stored cells omit one that a contract's default would supply and Python will not: a story-clusters `active` that declares no version. Each refusal is one closed `StoredLedgerFileRefused.reason`, and none repeats a cell or a message from the file ([Guardrail #11](../../../CLAUDE.md)). `src/admission/` holds the seven ledgers whose current contract alone cannot read their history: `council-run-records`, `host-fingerprint` and `task-performance`, and, through the migration their own schemas already carry, `item-health`, `summary-quality-evals`, `visual-design-attempts` and `story-clusters`. A host row comes back as its original validated cells, so a legacy row stays legacy and a repack keeps every original cell; `normalizeLegacyHostFingerprintRow` gives the normalized view Python's `load_stored` returns. `backend/tests/ledger/test_stored_row_reader_typescript.py` compares the reader with `load_stored` on files Python wrote.

**`LEDGER_DECLARATIONS` answers, for each of the 32 raw-and-compact ledgers, what makes two rows one record, which one survives, how a year file is laid out and which contracts read it** (`packages/ledger-file-writer/src/declare-ledger-settlement.ts`). A declaration carries the key, copied as declared data from the door table in `backend/idhazh/ledger/keys.py` where Python reads the ledger; the settlement; the `LedgerAdmission` that reads the ledger's history; the yearly layout, `single-group` for the five planner ledgers so their bytes do not change and `month-groups` for every other ledger, because the Data explorer reads a year file by byte range and skips months by their statistics; and `dateless`, true for `seen`, `published`, `feed-retirements` and `holdout-pairs`, whose rows have no `date` cell and are filed under the day of the file that carried them. A door declaration also says what a compaction does with a file of the ledger that its reader refuses, as `unreadable`: `set-aside` for every door ledger but one, and `refuse` for `host-fingerprint`, whose files are evidence of a machine and are never moved from their original path. A planner declaration has none: a planner member that cannot be read refuses the period. A maintainer decides whether a row is inside a period by `identity.covers`, as Python's `_inside` does, and never by a `date` cell. The registry is typed over the ledger names, so a ledger without a declaration, an extra one, or one filed under another ledger's name does not compile, and one test reads `config/ledgers.json` and holds the declared set to its `raw-and-compact` ledgers. The two native judge ledgers take their key from the judge bridge, so Python and TypeScript read one list.

A door ledger settles by the standard rule. `keepLatestAttemptPerUnit` keeps, per `unit_id`, the rows of the last file holding the unit's highest attempt, then `firstWinsByKey` keeps the first row of each key, or `preferByKey` keeps the one a preference chooses. Four ledgers' repeats can disagree, so they name a preference: feed-health (a read that carried entries wins, else the later check when the two recorded intervals do not overlap), item-health (the row that names `machine_job`), `holdout-pairs` (the later `marked_on`) and story-grouping (the newest observation; two different rows at one revision refuse). Four more settle in a mode of their own: harvest receipts keep every attempt and refuse a different receipt for one attempt, run-shards keep the last numeric count by the order the row was first filed in, story-clusters keep every accepted revision, sorted, and host rows are keyed by task and ranked per record, with the guard that refuses a settlement that would discard a historical reading (`preserveHistory`, which the compaction asks for and a reader does not). Every strategy refuses a row filed under another ledger, where Python refuses one only in those four modes. A settlement returns as values what Python only logs or ignores: each cell only a dropped row filled, and a preference that could not read a row, which Python answers by keeping the kept row without a word. The planner family settles by its own rule: no work-unit ranking, the earliest first sight of an address, and a conflicting duplicate refuses the period.

`backend/tests/ledger/test_ledger_settlement_typescript.py` settles the same in-memory rows through Python's `settle_rows` and through the declarations, one ledger for each kind of settlement, and holds the kept rows, the dropped-cell notices and the refusals equal. It also holds the key and `dateless` flag of every door-table ledger to its declaration. Python readers and the Gardener settle the same committed files, so the two must keep agreeing.

**`maintainLedgerPeriod` answers, for one period the caller chose and the files the caller names, which compact file they pack to and which of them may then be deleted** (`packages/ledger-file-writer/src/maintenance/maintain-ledger-period.ts`). The caller passes the ledger's declaration and registry entry, the period and the UTC day, month or year it covers, every source as a `state/...` path from the repository root, the cap on raw files a day, the compaction's writer identity and a staging folder that exists. No folder is listed, globbed or walked ([Guardrail #12](../../../CLAUDE.md)): the caller's commit listing is the only listing there is, so a file nobody named is never read and an unnamed file at the target is a refusal. Each source is read through `readStoredLedgerFile` with its ledger's admission. A day with raw files takes the oldest first, ordered by the instant and identifier each footer records, as Python orders them, up to the cap; the rest are carried over (`carried_over`), neither read nor offered for deletion. That day's rows settle through the declaration, the compact rows first and then each raw file, with `preserveHistory` on; every other day passes through unchanged and is grouped by `identity.covers`. A day or month file is one chunk, so it is one row group, as `render_period` writes it, and a year file is one chunk a month, so it has one row group per month; `writeCompactLedgerFile` writes it under `<staging>/state/compact/...`, never into its final place: the caller moves it.

Each source's SHA-256 is recorded when it is first read, a second read of one path must give the same bytes, and every source is checked once more after the write, so a source that changed, vanished or stopped being a regular file is a refusal and `delete_paths` is returned only when all of them still match. A year file over GitHub's large-file line is refused as `file-too-large` before anything is replaced. That line, 50 MiB, is `GITHUB_LARGE_FILE_BYTES`, a protocol constant and not a knob; `maxYearFileBytes` can only lower it, and it applies to a year file only. `writeLimits` can only lower the writer's cell and Arrow-byte limits, for a caller with a smaller memory budget, and applies to a door ledger only.

The answer, `PeriodMaintenanceResult`, is an in-process TypeScript type between two packages. It is not a persisted payload and has no Python reader. It is `written` (the staged file's path, SHA-256 and content digest, its row and row-group counts, `built_from`, every source it absorbed with its hash, the paths that may go and the notices a settlement raised), `empty` (no row survives: every source, a named target too, may go and no file takes their place), `verified` (the file at the target already holds what the sources give, so every other source may go; answered only when the caller asks for the target to be compared), `unchanged` (`already-current` when the target is the only source and nothing is waiting, `higher-precedence-compact` when a source of a coarser period is named) or `refused` with one closed word of `PERIOD_REFUSALS` and the path the caller named: `missing-local-member`, `changed-member`, `malformed-member`, `unsupported-member`, `unreadable-member`, `overlapping-members`, `target-conflict`, `settle-refused` (beside the settlement's own closed word), `unpackable-rows`, `file-too-large`, `write-too-large` (one write would pass the writer's cell or Arrow-byte limit, so nothing was written), `write-refused` and `read-back` (the file just written did not read back as it was written, so it was not put in place). No refusal repeats text from a file. A failure that is not a refusal throws `PeriodMaintenanceFailure`, which names the step it happened in and carries no file content in its message. The maintainer never moves a file. A file no build can read is refused (`unreadable-member`, or `unsupported-member` for a file that is not Parquet or JSON lines); the caller, the Gardener, sets it aside and names the sources again without it. Whether it may is the ledger's `unreadable` declaration.

Three kinds of ledger need more than the standard flow. A host fingerprint file keeps every original cell, so `src/host-layout.ts` ports Python's `HostLayout`: a day or month file takes the layout its rows need (the hardware capture alone is the native layout, any older row adds the `2026-11-28` compatibility columns, and a legacy stamp adds the four legacy CPU columns), a year takes the union its month files' footers show, and a row carrying a cell no layout holds is `unpackable-rows`. The chosen layout reaches the unchanged writer as a contract. `pair-verdicts` and `threshold-history` read each stored row through `admitSimilarityJudgeRow` in stored mode with the row's own date, run and attempt, as Python's `load_judge_stored` does (the `admitRow` hook of `LedgerAdmission`, `src/admission/similarity-judge.ts`): a stored feedback that is not valid is emptied with the same warning, and a draw that disagrees with its own attempt and a chat verdict that carries first-token diagnostics are refused, which the row schema alone would not do. The five planner ledgers go to their own packer, `packPlannerPeriod`, with the names `maintainLedgerPeriod` was given. A planner year is one row group, and a `.json` sibling among those names is `unsupported-member`. Before the packer answers `written`, it reads the staged file back with the reader the ledger's consumers use, so a damaged file is `read-back` and every source stays.

`backend/tests/ledger/test_period_maintainer_typescript.py` writes source files with Python, runs `maintainLedgerPeriod` over them, and renders the same period in Python (`settle_registered_rows` with `render_period`, or `render_grouped_period` for a year). It holds equal the written path, the deletion set, `carried_over`, the content digest, every row in order, every column's type, the envelope keys other than `written_at_ms`, `file_id`, `writer` and `writer_version`, and a year's row groups; Python then reads the TypeScript file back with `load_registered_stored`. The TypeScript Gardener chooses the periods, keeps the marks and indexes, lists the lost and empty days, sets an unreadable file aside, expires years, applies the budgets and commits ([ledger-compaction.md](../publishing/ledger-compaction.md#a-day)). One physical difference is known: the TypeScript writer names the element of a list column `item` where Python names it `element`, which shows in `gardener.recovered`, `task-performance.process_measurements` and `story-clusters.active` and `lifecycle`. PyArrow compares the two types equal, and the site check (`tools/check-publication`) accepts a TypeScript-packed file.

## Planner files without generic identities

The registered planner ledgers use the TypeScript-owned `PlannerFileEnvelope`
and their own row schemas. Format-specific typed readers
share the private I/O decoder. Python's generic readers retain their original
envelope and row types and refuse planner rows; the published-file check hands
planner files to the TypeScript reader by registered family, and the Gardener
reads and packs them in TypeScript. No old-family caller receives an optional
identity where its existing protocol requires one.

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

`backend/idhazh/ledger/raw_files.py` is the reader's half of the union above, written once so no reader invents its own:

| Call | What it answers |
| --- | --- |
| `list_raw_files(state_dir, ledger, days=None)` | every file under `raw/<folders>/<YYYY>/<MM>/<DD>/` whose envelope this build can read, oldest first; `days` names the only days to open |
| `read_day_files(state_dir, ledger, day)` | one day's files, oldest first, or a `ValueError` naming the first one it cannot read - for a caller that deletes what it read, such as day removal, and so may not skip a file |
| `raw_days(state_dir, ledger)` | which days have a raw folder holding something, from folder names alone |
| `settle_rows(files, key)` | the current rows of a union, each file's rows passed on their own, oldest file first: one file's rows per `unit_id`, then the first row of each `key` |
| `load_current_rows(state_dir, ledger, model=, key=, days=None)` | the raw files' rows, settled |

**Oldest first is an explicit sort, read from each file's envelope**: the day it covers, then `written_at_ms`, then `file_id`. A directory listing agrees today only because a `file_id` starts with its clock, and a reader that leaned on it would change its answer the day the name grammar did. Every file in a day folder is read whatever its suffix, because `ledger.format` may be JSON lines.

`run-shards` alone retains the original envelope's `written_at_ms` and `file_id`
on each stored row as `RunShardsProvenance`. Its latest numeric correction wins
by that order; a later null cannot erase a count. Daily and reopened-month
packing retain the original order, not the packing clock. This ledger-specific
rule does not change how any other ledger settles. Missing count provenance is
a named read refusal.

**The first row of a key wins, unless the key declares a preference.** Every ledger that reads this way keeps one record per key: a retirement per `endpoint_key`, a cleanup pass per `(date, run_id)`, a gardener task's pass per `(date, run_id, task)`, a census row per `(date, run_id, item_id)`, a measurement per `(url_key, output_digest, scorer_version)`, and a machine row per `(date, run_id, job, shard)`. Two stale checkouts can each file one address, as two work units, and the earlier one is kept. A key that declares a preference in `ledger/keys.py` keeps the later row where the preference says so. Item-health's does: a work shard's `record` stage files its census rows when the shard finishes, its commit step commits them once, and assemble files rows for the whole day afterwards; the row that names the machine that ran the item, `machine_job`, is kept. The hand marks' does too: of two marks of one pair of addresses, the one with the later `marked_on` is kept, and on the same day the one filed later. Either way a row is kept or dropped whole, and a cell only the dropped row filled is named in a warning. The TypeScript compactor settles the same files through the declarations described under [the stored-row reader](#the-door); the test that holds the two equal is `backend/tests/ledger/test_ledger_settlement_typescript.py`.

**A file this build cannot read is skipped, with one warning that names it**: a newer row shape, a row today's model refuses, a file that is not a ledger file, or one whose envelope names another ledger or another day than the folder it sits in. Only `ValueError` is caught. A missing parquet engine raises `ImportError`, and that stops the run, because skipping every file for it would read as a ledger with no history. **The compaction never skips**: it sets a file no build can read aside, byte for byte, and any other refused file holds the whole period back. A planner ledger, `host-fingerprint` and a period's own packed file are never set aside, so nothing is deleted unread.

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

**A ledger the compaction tends is read from up to four kinds of file, and each date from exactly one.** `backend/idhazh/ledger/ledger_files.py` asks the compact indexes what exists: a date whose year `index/yearly.json` names is read from that year's file; else a date whose month `index/monthly.json` names is read from that month's file; else a date `index/daily.json` names is read from that day's file; else it is read from that day's raw files. The raw files of a day an index already names are a re-run's, waiting for the next compaction, and are not read. A date two indexes name is read from the coarser, with a warning, so a pass that stopped between writing a period and deleting what it absorbed cannot count a row twice.

| Call | What it answers |
| --- | --- |
| `list_ledger_files(state_dir, ledger)` | every source a ledger is read from, oldest first - one compact file, or one raw day's files - and the holes |
| `load_ledger_rows(state_dir, ledger, model=)` | the rows of every source, settled once by `settle_rows`. `model` and the key come from the door table in `ledger/keys.py`, so a reader cannot settle a ledger by another ledger's rule |
| `load_days(state_dir, ledger, days, model=)` | the named UTC days' current rows, oldest day first - the bounded read. It opens the three indexes, the one compact file that serves each day, and the raw files of only the days no index names. A day of a packed year opens that year's whole file, once |
| `held_days(state_dir, ledger)`, `held_months(state_dir, ledger)` | which days and months the ledger holds rows for, read from the indexes and the raw folder names alone, so no data file is opened. A packed year names all its months and days |
| `month_days(month)` | every UTC day of a `YYYY-MM` month, for a caller that reads a month through `load_days` |

**`load_days` settles each day on its own.** So a key that carries no date - the eval ledger's - is settled within a day and never across days; only a whole-ledger read keeps one row across every day. Data explorer queries that want the newest holdout mark for a pair across several days must choose it in the query.

**A hole is served and reported.** From the first day the compact periods cover to the newest day they reach, every day must be named. A day that is not is a hole: its rows went somewhere no reader finds them. It is logged by name, and any raw files it still has are read. An index this build cannot read is read as absent, with a warning, so the reader serves the raw files it can still find rather than nothing.

**Coverage serves its days without a file.** The reader does not fetch a file for an `empty` period or a `lost` day. It warns by name for lost dates.

`ledger.load_retirements` reads this way and keeps its signature. It asks about its ledger's whole history, which violates the fixed-size input rule in [CLAUDE.md](../../../CLAUDE.md) Guardrail #12. A reader of item-health, summary-quality-evals or host-fingerprint names its days and calls `load_days`; one that calls `load_ledger_rows` is asking about the whole history and must use a fixed-size input.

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

## Two formats behind one door

| | parquet | JSON lines |
| --- | --- | --- |
| Written by | `ledger/parquet.py`, the only Python module that imports pyarrow, and `packages/ledger-file-writer` | `ledger/json_lines.py` |
| Envelope | the footer's key-value metadata | line one, an object of strings |
| Compression | `ledger.compression_raw` (snappy) or `ledger.compression_compact` (zstd) | `none` - it is plain text |
| For | every ledger by default | a payload a person reads in a pull request |

Every engine call stays on the thread that made it. `open_bytes` disables
read-ahead, and `read` disables threaded decoding. An engine worker that releases
Python-owned bytes needs Python's lock; during interpreter shutdown, the process
can abort or hang while that worker waits. The contract test in
`backend/tests/ledger/test_engine_threads.py` counts threads before and after
each tested engine call in a fresh interpreter. The short-lived reader test
keeps its row-count check and does not claim a clean process exit.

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

`backend/idhazh/ledger/arrow_schema.py` is a literal table, never inference from the first row: a nullable column whose first row is null would infer as a null type and refuse the second row.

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

**pyarrow is imported in exactly one statement, in `ledger/parquet.py`**. The `pyarrow` and `idhazh.ledger.parquet.pyarrow` banned-api entries in `pyproject.toml` block engine imports and direct access outside that module. So a swap - duckdb is the named candidate - is a change to that one file, apart from updating the host verifiers' footer checks.

1. Rewrite every function in `ledger/parquet.py` against the new engine. Keep their signatures.
2. Keep the envelope as the file's key-value metadata, and keep the column types
   `arrow_schema.py` names. Keep every engine call on its caller's thread; for
   DuckDB, use a one-thread connection because its `threads` setting defaults
   to the core count.
3. Update the two banned-api entries in `pyproject.toml` for the new engine's import and access names, and its line in the base dependencies.
4. Run `backend/tests/ledger`. The round-trip test reads back every model in both formats, and the committed files under `tests/fixtures/parquet/` are what an earlier engine wrote, so a swap that cannot read them fails there.

**A footer records its engine's version, so two engines never write identical bytes.** That breaks nothing: nothing compares a data file's bytes, only whether a path exists.

## The ledgers on the door

Every ledger whose rows a later run settles files through the door. The table says who writes each one, who reads it, and which day a row is filed under. What a new ledger owes before its first row is in [ledger-registry.md](ledger-registry.md#onboarding-and-offboarding).

| Ledger | Writer now | Reader now | Files under |
| --- | --- | --- | --- |
| feed retirements | none now; the rows already filed stay readable | `ledger.load_retirements`, which nothing calls now | the day each address was retired, because the row has no `date` field |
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
`GITHUB_SHA`, and a Gardener hand run takes `--git-sha`. Python readers reach these
ledgers through pyarrow ([What it costs to install](#what-it-costs-to-install)).

The [Council collector](../publishing/llm-council.md#units-judge-and-only-the-collecting-job-writes)
records the selected commit, workflow attempt, job name and Council run in the
file envelope. The row names the judged date, tenant, step and part. A retry's
later attempt wins when the reader settles rows by `unit_id`. Each tenant names
its own producer but retains the same run, attempt and commit.

**Some raw files name `migrate` as their job.** One-shot programs copied the committed files of earlier layouts onto the door, read every row back before they deleted the old file, and named themselves that way. `ServerJob` keeps `migrate` so a reader can still name those files' writer. Each program was deleted once it had nothing left to move; git history holds them.

**The eval ledger moved as `scores` and was renamed `summary-quality-evals` afterwards** ([ledger-registry.md](ledger-registry.md#design-rationale)). The one-shot migration moved `state/raw/scores/`, `state/compact/scores/` and `state/score-index/` to their new names. It read every old file, wrote every new one, read each back through this build's own readers, and only then deleted the old files. It proved that ledger rows, settled days and recorded measurements stayed equal. The migration is complete, and its utility and tests were removed on 2026-10-02.

**Git moves a file added under an old folder into the new one.** A merge or a rebase that meets the rename treats the folder as renamed, so a file another branch added under `state/raw/scores/` lands under `state/raw/summary-quality-evals/` still naming the old ledger, marked as a conflict. A person merging `main` into a branch that predates the rename runs `git -c merge.directoryRenames=false merge`, which leaves the file where it was filed for the program to move; a file merged any other way is found by its envelope and rewritten where it lies. The pipeline's commit step cannot do either: a run that started before the rename and pushes after it stops at that conflict, because the moved path is not one its own name lets it keep, so nothing it wrote lands. That is why the rename merges while no run is queued or running.

## What it costs to install

pyarrow is the largest thing the project installs, and it is a base dependency: `pip install -e .` installs it for every job that installs the package, whether or not that job opens a parquet file. Its beneficiary is the one module that writes and reads parquet, `ledger/parquet.py`. **An optional extra that only the jobs reaching the door install is the smaller install, and it is the one this project could not hold.** A check that follows a job's imports misses the next way in - a Node script that starts Python, or a verb held in a variable - and a job it misses fails at its first read of the door. A base dependency cannot be missed.

**What that costs is an estimate from GitHub's own step timings on ubuntu-latest (2026-09-29), not a paired measurement.** A plain install took 10 to 16 seconds (mean 12.9, over 13 runs) and an install with the engine 13 to 22 seconds (mean 15.2, over 10 runs). So the engine adds about 2 seconds to an average install - inside the spread between runs - and about 12 seconds at the widest, on each install that never opens a parquet file. pyarrow 25.0.1 declares no dependencies of its own, so it moves no version the project already installs. A reading taken on Windows is not quoted, because that wheel bundles different shared objects.

**The TypeScript writer's measured cost (2026-10-21) is local, not a GitHub runner estimate.** Apache Arrow 21.2.0 builds typed tables, `parquet-wasm` 0.9.0 writes Parquet, and Zod 4.6.7 validates rows; their beneficiary is every TypeScript ledger producer. The installed package-file bytes in this checkout's production dependency trees total 37,396,601 bytes (35.66 MiB), including the local contracts source, its separately installed Zod, and Apache Arrow's Node type dependency. On Bun 1.3.13, Windows x64, with a 12th Gen Intel Core i7-1265U (10 cores, 12 logical processors, 31.8 GiB memory), one registered one-row raw write with Snappy compression took 426.52 ms with a cold WASM start and 47.15 ms and 41.90 ms on the next two writes. The loaded WASM memory buffer was 3,407,872 bytes (3.25 MiB). These measurements describe this local machine only.

**Installed everywhere is not imported everywhere.** pyarrow is imported in `ledger/parquet.py` and nowhere else, and `ledger/persist.py` loads that module only inside the calls that write or read a parquet file, so importing the door loads no engine. The two banned-api entries in `pyproject.toml` hold the import and access rules, and `test_the_facade_does_not_load_pyarrow` in `backend/tests/contracts/test_ledger_package.py` holds the second half.

Every job that installs the package installs the same set, so whichever job saves `setup-python`'s pip cache saves pyarrow in it.

## Design rationale

**pyarrow, with duckdb named as the swap.** pyarrow is the reference implementation, so everything else reads what it writes, and its column interface maps onto a contract's fields. duckdb installs smaller but writes through SQL and brings a query engine where a writer is wanted. polars cost 186.7 MiB and 32.1 s for a dataframe surface nothing here uses; fastparquet took 123.2 s to install because it compiles against numpy. The one-import rule is what keeps the choice cheap to reverse. Measured 2026-09-24.

**The chunked compact writer writes its whole table in one call, not as a stream.** `transformParquetStream` takes batches one at a time and would keep one chunk resident, but the footer's key-value metadata, which carries the content digest, is fixed in the writer properties before the first row group is written. Streaming therefore needs the digest first: a second pass over every source row, or a patch of the digest in the finished footer. Neither is built. The one-call write keeps memory proportional to the period's Arrow data and refuses a period past wasm32's 4 GiB; a ledger whose year of Arrow data passes that limit is the case that needs the streaming design.

**The state root is an argument, not a module global.** Every ledger verb already takes one, so a trial run and the test suite point it where they write. A door that wrote relative to the working directory would write the real tree from a test, and a second global root would be a second redirect to keep in step.

**A JSON-lines file records `none` for compression.** The key says what was done to the file, never what the config asked for; a reader that picked a decompressor from a false value would fail on every JSON file.

**The door ships before any committed byte moves.** Moving a ledger's committed data is one-way, and keeping it out of the change that lays the door lets either be reverted alone.

**2026-09-28: the union ranks on each row, and a compact file keeps each row's writer.** A compact file holds many work units under one envelope, so ranking on the file's `attempt` would rank the compaction rather than the writers. Each row keeps the identity cells its raw file gave it, the one settlement rule - `raw_files.settle_rows`, and the TypeScript declarations held equal to it - reads them, and the door refuses a row whose own cells contradict its writer's. The file-level pick it replaced is gone, so a raw union and a compact rebuild cannot disagree (Fowler).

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

**2026-12-22: a stored judge row passes through the judge's own admission, not its row schema.** Python reads the two judge ledgers with `load_judge_stored`, which runs the judge's admission in stored mode with the file's own date, run and attempt. A repack through the row schema alone would refuse a file Python still reads (an invalid stored feedback, which Python empties) and would accept a row Python refuses (a chat verdict that carries first-token diagnostics). `LedgerAdmission` gained an optional `admitRow(cells, identity)` instead of a judge branch in the reader; the cost is one optional field that two ledgers use.

**2026-12-22: a year pack's memory grows with the writer's Arrow batches, not with the rows of its months.** The chunk stream holds one chunk's rows at a time, and the writer keeps the Arrow batches of the chunks it was given. Measured on `item-health` (151 columns; the process starts at about 385 MB) by packing month files as a year and reading the process's peak resident memory, with a throwaway script that is not kept: one real month of 14,990 rows peaked at 2,162 MB and three real months of 32,850 rows (119% more rows) at 2,249 MB, 4% higher, where reading the same three months and holding every row, without writing, peaked at 2,342 MB. With months of 4,000 rows, one month peaked at 849 MB and eight at 1,030 MB, about 26 MB for each added month, against about 99 MB for each when every row is held. The high-water mark of a pack is therefore the decode of its largest file, about 2 GB for a 15,000-row month, because `readStoredLedgerFile` materialises a file whole; reading by row group would lower it and is not built. A 12-month year of such months is estimated at about 3.2 GB (one such month at 2,162 MB plus 11 months at the 97 MB implied by 26 MB per 4,000 rows), against the 16 GB runner.

Trial traces use `state/raw/traces/pipeline-tests/<case>/<YYYY>/<MM>/<DD>/` but remain JSONL spans, not ledger-door files. Their declared case folders have a separate 90-day, report-only retention task; production traces stay at `state/traces/` with a 7-day task. Neither task owns a folder inside the other's claim, and the trial trace folders sit beside the compacting ledger folders under `state/raw/pipeline-tests/`.

**2026-10-21: The TypeScript ledger package uses TypeScript-only tests.** The
package's developer lifecycle and CI must not execute
Python, including from tests, and must not install Python dependencies for
this package check. Real WASM writes are read back through `parquet-wasm` and
Apache Arrow against bounded recorded compatibility fixtures. This avoids a
Python runtime dependency in TypeScript development; it gives up an executed
Python-reader check for each TypeScript change. The Python ledger reader
remains the format authority, but this package gate does not claim current
cross-runtime readback.

**2026-10-26: A checkpoint names evidence by file name, never by a local path.** An evidence reference is the file a check read. A path on one person's machine names that person, so the store refuses an absolute reference on save (`backend/idhazh/story_dataset/portable_evidence.py`). Free text follows the same rule: a local file keeps its name, and a folder-only path becomes `<local folder>`. A one-off re-key applied this to the retained checkpoints, recomputing every identity that depends on the change and restoring the result through the same reference checks a normal load runs.

## See also

- [ledger-registry.md](ledger-registry.md) - the registry, the lifecycle statuses and the check every writer asks.
- [ledger-lifecycle.md](ledger-lifecycle.md) - which entries each stage of a ledger's life leaves in its indexes.
- [state-ledgers.md](state-ledgers.md) - what each ledger answers, and why it files at the grain it does.
- [schemas.md](schemas.md) - how a contract is declared, versioned and read back.
- [../../concepts/telemetry-intent.md](../../concepts/telemetry-intent.md) - why `state/` moves to parquet under two roots.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #3, Guardrail #8, Guardrail #11, sections 2 and 10.
