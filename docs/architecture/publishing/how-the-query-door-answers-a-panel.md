# How the query door answers a panel

**Last Updated**: 2026-12-27

The query door is the one module a console panel calls to read a committed
ledger: `slice()` for rows and `ledgerReach()` for how far a ledger reaches, both
in `frontend/src/lib/data/ledger.ts`, in a reader's browser.
A page built at build time calls its twin, `sliceFromDisk()` in
`frontend/src/lib/server/ledger-disk.ts`, over the same files on disk. Browser
panels share the [packed-to-live handoff](#the-packed-to-live-handoff) by default;
it uses the same compact reader when live reads are disabled or ineligible.
Why a panel reads through one module at all is rule 4 of
[how-a-console-chart-gets-its-data.md](../../concepts/console-design/how-a-console-chart-gets-its-data.md).
This page is what the door does.

## What a panel asks for, and the four answers

A panel names a ledger, the columns it draws, a closed range of UTC days and, if
it wants, a filter:

```ts
const result = await slice('host-fingerprint', {
	columns: ['version', 'date', 'job', 'shard', 'fingerprint_version', 'cpu_logical_processors', 'cores', 'threads', 'mhz_max', 'mhz_at_probe'],
	from: '2026-09-01',
	to: '2026-09-30',
	where: [{ column: 'job', op: '=', value: 'work' }]
});
```

An elapsed run may file its rows under the run day after an observation crossed
midnight. Completion-day timing and memory panels request one preceding filed
day when it exists, then clip observations by their own UTC timestamp. This
does not enlarge the displayed window or include that day in filed-day counts.

The ledger name is checked against the catalog bound to the page keeper, so a
panel names a registered ledger and never a path. A filter is a column, an
operator and a value; the value is bound as a query
parameter, so no text a panel passes can become SQL (Guardrail #11). The door
refuses a request by name, before it fetches anything, when it names no columns,
names a column that is not lower case, digits and `_`, gives a day that is not a
real UTC day, puts `from` after `to`, or filters on an empty `in` list. Those are
the caller's defects, found the first time the panel runs.

The chart-contract check reads each call with TypeScript's parser. Columns may
be an inline literal or a named static array, including an imported declaration.
Unknown runtime expressions and `*` fail the check. Both date endpoints must be
present; shorthand fields carry the same boundary as explicit assignments.

Hardware's token chart also calls the named `tokenDeviations()` computation.
It runs authored DuckDB window/aggregate SQL over explicitly projected
item-health columns through this same staged keeper, file selection and shared
engine. It accepts validated numeric rules and dated settings metadata as
bound values, not caller SQL, paths or addresses. Its rows are transient
browser answers, not a stored ledger, export or explorer-origin read. The
[Hardware contract](console-machine.md#what-may-not-be-pooled) owns the cohort,
fixed historical bound, nullable warning rule and unavailable-history behavior.
Ordinary `slice()` projection and its four states are unchanged.

The Gardener panel asks `slice()` over the `gardener` ledger (including its
JSON-projected `recovered` list) for daily shard and task completion, and asks
`compactWrites()` once per session for coarse `monthly` and `yearly` pack
milestone evidence. `compactWrites()` chooses named coarse files from the
staged, consented indexes across the widest Console preset, prices their full
indexed length against the existing file and byte limits, and uses DuckDB range
registration to project each file's footer without retrying as whole-file
reads. Daily pack footers are never range-scanned across ledgers, and widening
presets or refreshing live telemetry reuses settled coarse milestone reads
while widening or delta-refreshing only the `gardener` slice.

Everything else comes back as one of four answers, so a panel draws the right one
of four nothings without inspecting an error:

| # | Answer | When |
| --- | --- | --- |
| 1 | `ok`, with the rows | At least one row matched. The rows are what the files hold, returned in file order without a full-width sort; the door never merges two rows, because the compaction already wrote one row per record |
| 2 | `quiet` | Every day asked for is covered and nothing matched, or the whole span lies after the newest day compacted or before the ledger began. A filter that matches nothing is `quiet`, never an empty `ok` |
| 3 | `missing` | The ledger has no `daily.json`: it is not packed yet ([what the site holds](#what-the-site-holds-for-the-door)). A panel reads only published ledgers. Its fault is `not-packed` |
| 4 | `unreachable`, at a day | The first day the door could not answer, and the console says why. A file the ledger should hold and does not is named as one of four faults ([below](#when-a-file-is-missing)); the other causes are a named file that arrived at the wrong length or could not be fetched, an index this build will not act on, and an engine that could not run the query |

`ok` and `quiet` carry `first`, the first day the answer covers: the span's own
first day, or the ledger's first day when the span starts before it. The days
before a ledger began are outside the ledger, not missing from it, so the door
cuts them and names the day it answered from, as the Data explorer does
([its cut](how-the-query-door-answers-a-written-question.md#compact-selection-live-overlay-and-failure)). The
span's end stays where it was asked to end, so no caller clamps its span to a
ledger's first day.

`ok` and `quiet` carry `through`, how far the ledger is packed: the newest day
any index names, `null` before the first compaction, so a panel can say how far
its data reaches. A day after `through` has not been compacted yet, so it is
clamped away rather than drawn as a zero. `ok` and `quiet` also carry `lostDays`, the days in the span an
index records lost, ascending: each has no record, so a panel says so rather than
drawing it as a day with no rows, and the other days are drawn as usual. A span
of nothing but lost days is `quiet` with every day in `lostDays`. They carry
`setAside` too: each period the span is read from whose packing set files aside
unread, keyed by the period's `covers`, with how many, so a panel can say its rows
may be short. `missing` and
`unreachable` carry `fault`, the name of the missing file behind them, or `null`
for an `unreachable` with another cause.

## Which files a span reads

The ledger carries its own indexes, because a browser cannot list a directory:
`state/compact/<registered-prefix>/index/daily.json`, `index/monthly.json` and
`index/yearly.json`, written together by the gardener's compaction task - an
index for a period never packed names nothing - and declared as
`CompactIndexSchema` in
`packages/common-contracts/src/schemas/ledger-index.schema.ts`.
The door reads the [current compact index](../contracts/persistence.md#what-an-index-entry-says).
Site staging trims file entries and no-file coverage to the same window and
copies only the Parquet members.

The prefix is the ledger's `prefix` list in the committed
`config/ledgers.json`, joined with `/`. The validated frontend catalog checks
each segment before exposing the entry and refuses unknown names or ambiguous
prefixes. The pure path helpers take that catalog explicitly and use the same
prefix for compact files and indexes. The browser does not read raw listings.
Ordinary panel and disk readers use the configured catalog; the Data explorer
binds its reader to the catalog fetched for its source. Thus `dispatches` resolves under
`state/compact/feed-ingest-plan/dispatches/`, while `host-fingerprint` keeps
`state/compact/host-fingerprint/`. Missing-file build warnings name the ledger,
not its family's folder.

Each published ledger also has a payload ceiling for its registered compact
index folder in `config/idhazh.json`. The contract check derives the longest
daily and monthly indexes from that ledger's configured compaction policy and
requires at least twice their gzip size. The bundle gate uses the same checked
prefix for ownership: no ledger files means not packed yet, while compact or
raw files without their compact index still fail. A nested ledger is not an
exception to either check.

1. **`daily.json` first; `monthly.json` only when the span starts before the
   oldest day `daily.json` names; and `yearly.json` only when it starts before the
   oldest day those two name.** When `daily.json` names no day, the door reads
   the other two, to learn how far the ledger is packed. The packing moves a
   closed month's days out of `daily.json`, so while it names a day, its newest
   day is the newest any index names. A span of 30 days or less reads one index.
2. **For each day, the coarsest period that holds it**: the year file when
   `yearly.json` names that year, else the month file when `monthly.json` names
   that month, otherwise the day file. A day is read through exactly one file, so
   a day two indexes name is read from the coarser - reading it twice would double
   every number drawn from it.
3. **A day no index names, between the oldest day any index names and
   `through`, is a hole**, and the answer is `unreachable` at the first one,
   named `day-missing`. Drawing the days around it would be an undercount nobody
   could see. A span that starts before the oldest named day is cut there:
   those days are before the ledger began, and the answer names the day it
   starts from as `first`. A span that ends before that day is `quiet`.
4. **An entry with `rows: 0` is never fetched, and neither is one that names no
   file.** An entry `empty` held no row and an entry `lost` lost its rows, so
   neither has a file ([../contracts/persistence.md](../contracts/persistence.md#what-an-index-entry-says)).
   A span of quiet days loads no engine at all.
5. **A day an index records lost is named, never drawn.** It is a daily entry
   `lost`, or a day a month or a year lists in its `lost_days`; only a day is
   ever `lost`. It is not a hole, because an entry names it; the answer lists it
   in `lostDays`, and the door reads the rest of the span as usual. A period
   whose entry counts files set aside unread (`set_aside`) is read as usual too,
   and the answer names it with its count in `setAside`.
6. **A file whose decoded length differs from its entry's `bytes` is refused**, and
   so is one that does not arrive; one the site answers is not there is
   `file-missing`. The decoded length, never `Content-Length`,
   because Pages compresses what it serves. A year file read by byte range is
   held to the same rule by the length the engine opened it at.
7. **A day in a packed year is read from its year file by byte range.** In a
   browser the engine asks the host for the year file's footer and then for the
   parts of the months the query touches, because the gardener writes a year file
   one row group a month. One month of 10 columns out of a 29.8 MB year cost
   243,046 bytes, a tenth of that month's own file
   ([the measurement](../../reference/benchmarks/what-a-month-out-of-a-year-file-costs.md)).
   Each read asks at an address no earlier read used, so a deploy between two
   reads cannot make the host send the whole file
   ([below](#how-a-year-file-is-read-by-byte-range)). A day file and a month file
   are fetched whole, and at build time every file is.

A staged index uses `cache: 'no-cache'`: the browser checks with the host on
each new read session, even if its saved copy is still fresh. The host can
confirm an unchanged index without resending its body. The page then keeps
that answer (next section). Remote compact index JSON files (`daily.json`,
`monthly.json`, `yearly.json`) and live snapshot reads (`state/live/`) use
`cache: 'no-store'` because both are mutable. A staged or remote archive data
file is asked for with `?v=<rows>-<bytes>` from its entry: a compact file is
written once, so `compactBytes()` requests it with `cache: 'default'` and the
browser HTTP cache may keep it for as long as that version names it. A year
file read by byte range is asked for at that address with one more part,
`read`, which no earlier read used.

Whole data files are asked for with `priority: 'low'`. A page can want many at
once over one connection, and without the hint the engine's own code, which no
query can run without, waits behind them.

### The packed-to-live handoff

A registered `raw-and-compact` ledger consented for publication uses the live
handoff without a per-panel flag. With no live destination configured, or
for an ineligible ledger, the panel reads staged files. If the archive is
enabled, one validated registry read per
browser read session must confirm the same ledger, prefix and consent before
either remote source can supply data. The Data explorer's written questions
still use their own registered source and do not use this handoff.

1. The site's indexes own every staged date through their watermark, including
   empty and lost dates. The reader does not use a remote copy to repair a
   historical hole. An incomplete staged index set cannot establish a handoff.
2. The archive's three named indexes establish which later days are already
   packed. Only dates overlapping the request and the newest
   `ledger.live_max_tail_days` through that watermark can be read from the archive.
   The coarsest index owns each day, but a row-bearing full-year pack is never
   fetched from the archive. A month that overlaps staged history contributes
   only its archive-owned days.
3. Live contributes only days listed in the validated snapshot after both packed
   watermarks. An absent live manifest is not a failure. A refused manifest
   leaves its tail unverified. If the archive is disabled, staged coverage must
   account for any packed dates claimed by the manifest. If an enabled archive
   cannot verify the claimed coverage, only its verified packed dates may be
   used; the newer tail is unavailable. A ledger
   with all three archive indexes absent can start from live only when neither
   the site nor the manifest claims compaction.

Reach reads only indexes. It describes the dates the panel can ask for, not
the files it has received. `panelHandoff` memoizes each ledger's resolved
handoff promise for the life of the read session so concurrent and subsequent
`reach()`, `slice()` and `tokenDeviations()` calls on the same ledger share one
validated resolution instead of re-decoding and re-validating daily, monthly,
yearly and live indexes on every panel read. Rejected promises and blocked or
failed resolutions are evicted after settlement so transient failures remain
retryable; `refreshPanelLive()` and `startAfresh()` recreate `panelHandoff` to
reset the cache. A slice prices distinct remote files at their full
indexed sizes against the existing explorer file and byte limits before
fetching any. If the combined recent archive and live reads do not fit, it
drops the live files first; if the archive alone does not fit, it keeps only
staged files. Remote bytes, never repository URLs, are registered in the
engine. If a file fails, usable siblings still answer and the panel names the
gap and its source. A failed read with no served dates is unavailable;
verified empty history remains quiet with a partial coverage note. The result
names the dates actually covered by each source, adds
the snapshot's UTC generation time only if live dates were served, and keeps
lost days separate from unread files and files set aside by the packer. A
partial answer is not kept as a completed window.

## What a page keeps

A page keeps what the door read for it, so nothing it fetches whole crosses the
network or enters the engine twice. A year file read by byte range is the
exception: each read asks the host for the parts it needs again. The keeper is
`frontend/src/lib/data/page-keeper.ts`; it also holds the immutable catalog
that validates ledger names and supplies their path prefixes.

- **Each index is read once a page and kept.** Every slice and every reach on the
  page acts on the same `daily.json`, `monthly.json` and `yearly.json`. Two asks
  at the same moment share one fetch. A 404 is kept, because it is an answer; a
  fetch that threw is not, so the next ask tries again.
- **Each data file fetched whole enters the engine once, and the page keeps its
  name, never its bytes.** A file is known by its path and the version its entry
  names. A browser's engine takes the buffer it is handed and leaves the page's
  copy empty, so bytes kept on the page would read as an empty file the second
  time. A year file read by byte range never crosses as bytes and is never kept:
  each read has the engine open it at an address of its own, and the engine drops
  it when the read ends, answered or not. A file of the wrong length is neither
  registered nor kept, and a file that is not there is kept as absent.
- **Each held file's Parquet column set is cached per `(path, version)` in the
  keeper.** `presentColumns()` in `slice-query.ts` reads top-level column names
  for uncached files in one batched `parquet_schema(...)` query and stores each
  file's `ReadonlySet<string>` on its keeper, sharing in-flight lookups across
  concurrent slices without letting one failed batch poison a healthy sibling.
  Repeated and overlapping slices skip schema inspection altogether; `release()`
  clears the cache alongside registered file names.
- **The engine starts beside the selected data fetches**, after the indexes have
  passed validation and selected non-empty files. Quiet spans, missing indexes
  and holes start no engine. A failed data fetch can overlap startup, but its
  bytes never enter the engine and its named fault is preserved. Whole-file
  downloads and year-range reads use the same startup order.
- **Each console line is printed once for the page's life.** Every panel that
  meets one missing file prints the same line, so fifteen panels on a page
  print it once.

`ledger.ts` makes one keeper with the configured catalog when a panel first
asks and keeps it until the page is reloaded. The Data explorer makes its reader
after it fetches its catalog. `sliceFromDisk()` makes a fresh keeper with the
configured catalog for each call, so it reads the
indexes as the disk holds them then, and drops every file it registered when the
call ends: a build reads many ledgers in one process, and a development server
reads `state/` again as it changes.

**What an open tab shows after a deploy: the staged data it opened with.** The
[Console refresh controls](what-sits-above-every-console-route.md#run-completion-and-record-reach-are-different-dates)
can replace the live snapshot and recheck its archive handoff without
discarding packed files. Full refresh or a reload also replaces the staged
inventory. A day file the deploy re-packed or removed, and that the page
had not read yet, answers
`unreachable`, and the console says why - it arrived at a length its kept entry
does not give, or it is not there, which is `file-missing`. A reload fixes both.

**Why the index is kept rather than read again.** A console route draws one
window for the page, and a panel that read a newer index than its neighbour would
stop its rows on a different day beside it. Reading the
index again before every slice would also put one more round trip in front of
each one, where the cold-load design allows four serial round trips in all.

Whole-file data and core wasm can progress independently after file selection;
neither should wait for the other.

### What panel controls can safely repeat

Panel Refresh uses the route's declared query and its current filed bounds,
including a preceding filed day when the chart requires one. It revalidates
the named ledger indexes, allows missing files to retry and bypasses the
settled query answer. Already registered, versioned files remain reusable.
An eligible ledger also joins the shared live manifest check. A newly seen
live generation remains available to the route-level refresh; a panel click
does not broadcast a route refresh. Compatible reads still coalesce through the
query window. A failed, partial or superseded answer leaves the chart and its
query explanation untouched, as does a result that shortens verified
coverage, adds a lost day, or increases the number of files set aside.

The optional DuckDB Query disclosure comes from the successful execution,
not chart metadata or hand-authored samples. It renders the same explicit
selection, date limits and predicates over the registered Explorer alias
instead of engine-local file names. Coalesced panels can show a shared column
union; different reads remain separate statements. The browser does not
persist this evidence. A skipped scan, a missing or partial record, a table
not consented for Explorer, and a calculation with no portable registered
statement have no query disclosure. A query outside Explorer's date or
address limits can be copied but not opened as a link. Explorer independently
reads its own source and may not hold the same version of the files.

## How far a ledger reaches

`ledgerReach(ledger)` answers the oldest and the newest day a ledger holds, and
where its rows stop, from its indexes alone. Every console window ends on the
site's newest published day
([the window](which-console-surfaces-follow-the-window-and-which-say-why-not.md#one-window-governs-the-page)),
and a route reads exactly that window and no day before it, so the reach is how
it learns where a record's rows stop when none of them is in the window:

| # | Answer | When |
| --- | --- | --- |
| 1 | `ok`, with `first`, `through` and `lastRows` | `through` is the newest day any index names, a month counting through its last UTC day and a year through 31 December: the same day a slice returns. `first` is the oldest day any index names, a month counting from its first day and a year from its 1 January. `lastRows` is the newest period whose file holds rows - a day, a month or a year, as the index names it, a day before a month before a year - or `null` when no entry holds a row. Its `fault` is `index-missing` when there is no `monthly.json` or no `yearly.json`, and `first`, `through` and `lastRows` are then what the indexes that are there name |
| 2 | `quiet` | No index names a day yet |
| 3 | `missing` | There is no `daily.json`: the ledger is not packed yet. A panel reads only published ledgers. Its fault is `not-packed` |
| 4 | `unreachable` | `daily.json` is one this build will not act on, or could not be read. It carries no day, because the reach asks for none; the console says why |

It reads all three indexes at the same time through the page's keeper, so a slice
asked after it reads none again, and it starts no engine. A `monthly.json` or
`yearly.json` this build will not act on leaves the days the other indexes name,
and the console says why. A packed year counts from its 1 January even when the
ledger's first rows came later in it. An entry with no file counts like any
other, so an `empty` or a `lost` newest day is still `through`. The logic is
`frontend/src/lib/data/ledger-reach.ts`, which reads each index with the slice's
own reader, so the two never disagree about what an index says.

## When a file is missing

A packed ledger lists its own files in its three indexes, so a file it should
hold and does not is a named fault, never an empty answer. The rule, the four
names and what the gardener does about each are on the compaction's page
([ledger-compaction.md](ledger-compaction.md#the-three-indexes-and-a-file-that-is-missing)).
`LEDGER_FAULTS` in `frontend/src/lib/data/slice-shapes.ts` declares the names,
and this is what each one draws:

| # | Fault | What is missing | A slice answers | A reach answers |
| --- | --- | --- | --- | --- |
| 1 | `not-packed` | `daily.json` | `missing`, and the route's note says the record is not packed yet | `missing` |
| 2 | `index-missing` | `monthly.json` or `yearly.json`, while `daily.json` is there | A span that needs only the indexes that are there draws; one that reaches back far enough to need the missing one is `unreachable` at its first day | `ok` from the oldest day the other indexes name |
| 3 | `file-missing` | A file an index names | `unreachable` from the first day that file covers in the span | Unchanged: a reach reads no data file |
| 4 | `day-missing` | A day between the oldest and the newest packed day that no index names | `unreachable` at that day | Unchanged |

**Each fault prints one console line**, in one shape - the fault, the ledger,
the committed path and what is wrong. A remedy follows only when the fault
identifies one:

```text
[ledger] file-missing summary-quality-evals state/compact/summary-quality-evals/daily/2026/09/12.parquet: daily.json names it; it is not there. Reload; if it stays, re-pack that day.
```

The line names no span, so every panel that meets one fault prints the same
line, and the page keeper prints it once for the page's life; a build-time call
prints it once a call. The line is `faultLine()` in
`frontend/src/lib/data/slice-reader.ts`. A route's note for a record uses the
same names: a record whose packed file or packed day is missing says which,
because each has its own fix (`recordNotes` in
`frontend/src/lib/console/recording.ts`). A record read whole gets a plain line
for each day it has no record for, and one for the files its packing set aside
unread, which names the folder a person reads them in,
`state/raw/<ledger>/set-aside/`.

**Some gaps are expected, and none of them is a fault or a request**: a day
before the ledger began is cut and the answer names its `first`, a day
after the newest packed day is clamped away, an entry with `rows: 0` or one that
names no file is never fetched, a lost day is named in `lostDays`, a period that
set files aside is named in `setAside`, and an empty
`monthly.json` or `yearly.json` names nothing. None of them makes the door
ask the site for a file that is not there, and `frontend/tests/ledger-door.spec.ts`
counts what a byte source is asked to prove it.

## Where each file is asked for

The address is composed in `frontend/src/lib/data/slice-reader.ts` and nowhere
else, from the keeper's catalog, the registered ledger name, the period and a
`covers` the index guard has already checked:

- `<prefix>/state/compact/<ledger>/index/<period>.json`
- `<prefix>/state/compact/<ledger>/daily/<YYYY>/<MM>/<DD>.parquet`
- `<prefix>/state/compact/<ledger>/monthly/<YYYY>/<MM>.parquet`
- `<prefix>/state/compact/<ledger>/yearly/<YYYY>/<YYYY>.parquet`

`<prefix>` is `visuals.asset_base_url` in `config/idhazh.json`, or SvelteKit's own
repository prefix when that knob is empty, which is the shipped default. It comes
from the build, never from a payload, so no fetched text can move where the door
asks. The query a data file is asked with, `?v=<rows>-<bytes>`, and the `read`
part a year file read by byte range adds, are made in
`frontend/src/lib/data/fetched-bytes.ts` from the index entry and from random
bits, never from fetched text. On disk the same paths sit under the state root
handed to `sliceFromDisk()`.

## What the site holds for the door

The site holds compact files only for ledgers whose validated entries in
`config/ledgers.json` set `publish_to_data_explorer` to true. The build copies
their three indexes, trimmed to the widest console span, and every compact file
those indexes name, to the same path under `state/`. The staging script writes
these files into the git-ignored `frontend/static/state/`; the bundler carries
them into the site. A copied data file is byte for byte the compact ledger.
Trimmed indexes are build outputs with the existing `CompactIndex` shape. The
registry is copied verbatim to `config/ledgers.json`. The build derives its
eligible names from registry consent; there is no second publication list.

- **The trimmed indexes are the list.** The build reads the named indexes and
  files only; it does not walk raw or compact directories. A file whose entry
  has `rows: 0` is copied too,
  so every entry resolves, although the door never asks for one. An entry
  `empty` or `lost` names no file, so nothing is copied for it and nothing is
  reported missing; it stays in its trimmed index.
- **A consented ledger with no compact folder is not packed yet, and the build
  goes on.** Every ledger starts that way. The copy checks
  `state/compact/<prefix>/`, stages nothing for that ledger and prints one line
  in the build log. The door then finds no `daily.json` and answers `missing`.
  A compact folder deleted by accident reads the same way; the log and bundle
  gate report name the ledger.
- **A consented ledger missing any of its three indexes stops the build**, which
  names the ledger and each missing index. A browser asks for a
  ledger's indexes before anything else, so a 404 there would be the only sign
  that the site copy is incomplete.
- **The cap is the widest console span, anchored on the ledger's data.** On
  2026-10-03 that span is 90 UTC days. It is counted back from the newest day
  any of the three packed indexes names: a day as itself, a month through its
  last UTC day and a year through 31 December. A period is copied whole when it
  overlaps that span, so a month or year can make the oldest reachable day older
  than 90 days, and nothing older than that overlapping period is named. The
  rule is one function, `frontend/src/lib/data/site-window.ts`. The explorer
  uses its configured reach for direct compact reads.
- **Raw files are never staged for the site.** A writer's new raw data waits
  until compaction creates indexed compact files. Historical raw storage and
  packing are unchanged.
- **A data file an index names and the tree lacks does not stop it.** The build
  copies the rest and puts a `file-missing` warning, naming the file, on the run's
  page; the door answers `unreachable` for a span that reaches that day.
- **The canary build uses its own `STATE_ROOT`**, and a missing root stops the
  build rather than publishing nothing.
- **With `visuals.asset_base_url` set, no ledger file is copied**, because the
  door asks that host. Whoever sets it puts each `state/compact/<ledger>/` tree
  there, and the bundle gate skips the ledgers' keys. The registry still ships
  from this site, because the page reads it as the site's declaration of what it
  can show.
- **Panel coverage is checked against consent.** The named backend panel-query
  test verifies that every browser panel ledger is enabled in the registry and
  has the required row columns. `feed-health` is not enabled for the explorer;
  a build-time reader uses it through `sliceFromDisk`.

**What it weighs, and what bounds it.** Day and month indexes are bounded by each
ledger's declaration: `daily_keep_days` plus 31 day entries and the months its
window keeps, or the months awaiting yearly packing. A ledger that keeps rows
forever packs years, so the yearly index grows by one entry a year rather than by
one month forever. Each explorer-enabled ledger's index directory has a
`page_weight.payload_ceilings_bytes` key at least twice its longest bounded day
or month index. Most keys hold 2,200 gzipped bytes. The `gardener` key holds
2,064, exactly twice its longest index: a day index of at most 76 entries, 45
kept days plus one whole month of 31, weighs 1,032 bytes at gzip -5. The copied
registry has its own
`config/ledgers.json` key of 3,600 gzipped bytes. With explicit explorer consent,
the registry weighs 1,761 bytes at Node gzip -5 on the GitHub Ubuntu runner,
measured on 2026-10-22 UTC. The allowance preserves at least twice that size;
the contract check also enforces this rule for the registry. The bundle gate weighs all
three indexes and the registry; the config check (`tools/check-config`)
also fails when a day or month keep window grows past its bound. A ledger not
packed yet has no file in the build, so the bundle gate reports its key as not
weighed and names the ledger. That key fails nothing, so CI and the publish
after a push to `main` go on while the ledger waits for its first packing. The
gate looks only for compact files under `state/compact/<prefix>/`, so a
consented ledger with compact data in the build and no index still fails the gate
(`frontend/scripts/payload-ceilings.mjs`). Size a key from
the runner's reading, because another zlib build, such as zlib-ng, can read
the same index about 4 percent smaller. **The data files carry no ceiling, and no
gate yet weighs what one span reads.**

Historical measurement from 2026-10-03 on this shared Windows machine, from a
real build of the committed `state/` after raw-day listings were staged; it is
not the current compact-only output. The whole built site
weighed 160,958,761 bytes, or 153.5 MB, beside the 1,073,741,824-byte Pages cap.
That leaves 870.5 MB before GitHub Pages refuses the deploy. The compact ledger
files under `build/state/compact/` weighed 15,809,007 bytes, or 15.1 MB, in all:
the now-removed `candidate-models` ledger 87,319 bytes,
`counterfactual-scores` 828,742 bytes,
`host-fingerprint` 357,233 bytes, `item-health` 4,349,116 bytes, `published`
947,535 bytes, `seen` 4,560,565 bytes and `summary-quality-evals` 4,678,487
bytes. The raw-day tier added these listings and writer files:
`counterfactual-scores` 2 listings and 6 files, 135,442 bytes; `host-fingerprint` 2 listings and
58 files, 721,224 bytes; `item-health` 2 listings and 30 files, 1,841,816 bytes;
`published` 1 listing and 7 files, 87,595 bytes; `seen` 2 listings and 5 files,
234,524 bytes; and `summary-quality-evals` 3 listings and 50 files, 1,433,599
bytes. That reading is not a gate; the built-site check is the gate and the cap
is the platform limit.

## How a year file is read by byte range

In a browser the page keeper hands the engine a year file's address rather than
its bytes, a new address for each read, through `registerAddress` in
`frontend/src/lib/data/engine.ts`, and the engine drops the file when the read
ends. The engine opens the file with a 1-byte GET and a `HEAD`, then asks only for
its footer and for the parts of the row groups the query touches. Which periods
are read this way is `RANGED_PERIODS` in `frontend/src/lib/data/slice-reader.ts`.
`sliceFromDisk()` reads every file whole, because the engine's Node half reads no
host. Five facts shape the design.

- **The engine's own default reads an address whole.** DuckDB-Wasm opens with
  `forceFullHTTPReads` on, and then reads a registered address in one GET with no
  `Range`. `engine.ts` opens the database with it off. A read answered 200 rather
  than 206 also makes the engine take the whole body without a word, so every GET
  for a year file must name a range and be answered 206.
- **Pages answers a `HEAD` that carries a `Range` with 200 and the full length.**
  The engine takes a file's length from that `HEAD`, and accepts a 200 only while
  `allowFullHTTPReads` is on, so that setting stays on. The length it opened must
  equal the entry's `bytes`, or the slice is `unreachable` and the console says
  `<path> opened at <n> bytes to be read by range, and its entry says <m>`.
- **Pages ignores the query string.** `?v=a` and `?v=b` get the same bytes and the
  same ETag, so nothing in the query reaches the host. The browser keeps what it
  fetched under the whole address, query and all, so the door gives each read of a
  year file an address of its own: the version its entry names, and a `read` part
  of 64 random bits made when the read starts, in
  `frontend/src/lib/data/fetched-bytes.ts`. A counter would not do: it restarts
  with each page, and the browser keeps what one page fetched for the next. The
  engine reads the file under a name it mints for that one read.
- **A year file is written once and never rewritten in place.** The gardener
  writes it when the year is packed and never again, so ranges read at different
  times all come from the same bytes.
- **Every Pages deploy gives every file a new ETag**, over the same bytes. Chromium
  asks for a range it does not hold, at an address where it holds others, with
  `If-Range` naming the ETag it kept, and a host that honours `If-Range` answers a
  changed ETag with 200 and the whole file. At an address no earlier read used the
  browser holds nothing, so the only ETag a read names is the one the host gave
  that same read. This must hold whether the same page reads again or a new page
  opens while what the first page fetched is still fresh, within Pages'
  `max-age=600`: every GET for the year file must be answered 206.

**Pages honours `If-Range`, measured on the live site.** A ranged GET whose
`If-Range` names the ETag Pages serves now is answered 206 with the range; one
naming an older ETag, or a date before the file's, is answered 200 with the whole
file. Every file in one deploy carries that deploy's time as its `Last-Modified`
and in its ETag, eleven seconds after the build job ended, so the build cannot pin
it, and an unchanged file still gets a new ETag. Reading each year file at an
address no earlier read used is what keeps a deploy from costing a whole file, so
a published ledger packs a year as soon as its own declaration says
([../../concepts/config/idhazh-gardener.md](../../concepts/config/idhazh-gardener.md#the-compaction-declarations-that-ship)),
and a console read may reach a year file.

**Pages compresses a range only when the request accepts compression, measured
on the live site.** It sends a `.parquet` as `application/octet-stream` and
compresses it on request like any other file. The eval ledger's day file for
2026-09-01 is 180,579 bytes, and 166,859 compressed:

| Request | Accepting gzip | Accepting `identity` only |
| --- | --- | --- |
| `HEAD`, `Range: bytes=0-` | 200, compressed, length 166,859 | 200, length 180,579 |
| GET, `Range: bytes=0-0` | 206, compressed, `bytes 0-0/166859` | 206, `bytes 0-0/180579` |
| GET, `Range: bytes=90000-90999` | 206, compressed, `bytes 90000-90999/166859` | 206, `bytes 90000-90999/180579` |

A browser always asks the second way. The Fetch standard adds
`Accept-Encoding: identity` to every request that carries a `Range`, and page
code cannot change that header, because only the browser may set it. Chromium
sent `identity` with all three against the live site and got the right-hand
column, so the engine reads a year file's own bytes and opens it at its true
length, and the spec's host compresses nothing. A request with no `Range`, such
as a day file fetched whole, does come back compressed, and the browser unpacks
it before the engine sees it.

**One case is not covered: a deploy inside one read.** A deploy that lands between
a read's first request and its last gives the file a new ETag mid-read, and the
read's next range names the ETag it began with, so Pages sends the whole file. A
read takes about 11 seconds on a slow mobile link, and a deploy came about every
85 minutes (17 deploys in the 24 hours to 2026-10-01 02:00 UTC), so about 1 read
in 500 on such a link is caught (ESTIMATE), and fewer on a fast one.

**What it costs: a page that reads one year file twice fetches it twice.** The
engine keeps nothing of a file it dropped, and the browser holds nothing at the
new address, so a second read of the same month asks for the same ranges again:
243,046 bytes in 9.0 seconds on the slow link measured, against 15.1 seconds for
that month's own file fetched whole
([the measurement](../../reference/benchmarks/what-a-month-out-of-a-year-file-costs.md)).

## The index copy, and the stamp it reads

`frontend/src/lib/data/compact-index.ts` is the frontend's hand copy of
the compact index and its file and coverage records, with the stamp this build reads.
`frontend/tests/contract-copies.spec.ts` holds it in step
([../contracts/schemas.md](../contracts/schemas.md)).

**An unsupported stamp is refused before any data file is fetched.** The
answer is `unreachable` from the first day asked, with both stamps in the
console. The guard checks the ledger, period, and both lists; only validated
file entries can name a fetch. The ordered view of both lists determines
range bounds and distinguishes quiet periods, lost data, and holes.

## The engine

`frontend/src/lib/data/engine.ts` is the only module in `frontend/` that imports
the query engine, `@duckdb/duckdb-wasm`, taken at a caret range like every other
dependency. Nothing pins it: the door's oracle runs against whatever version is
installed, so an upgrade that breaks a query or the add-on below turns that test
red on the pull request that raised the version.
`frontend/tests/chart-vocabulary.spec.ts` holds that to one importer, holds every
panel to `ledger.ts`, and holds `sliceFromDisk()` to the modules under
`frontend/src/lib/server/`.

**Every file the engine holds is named `door/<n>.parquet`**, and the engine mints
the name from a counter, never from an index, a `covers` value or a caller, so no
fetched text can name a file. So every file the door registers sits under one
directory, which an engine that admits a single directory can still read.

**One build ships to the browser**: the single-threaded one that needs WebAssembly
exception handling. The threaded build cannot load the parquet add-on
([duckdb-wasm#2041](https://github.com/duckdb/duckdb-wasm/issues/2041), open on
2026-12-31). A browser without the feature gets `unreachable`. Count the emitted engine
assets in deployed size even though they load lazily
([../../reference/site-weight.md](../../reference/site-weight.md#optional-assets)).

**The device keeps one content-named engine cache.** The client build reads
Vite's manifest from the engine entry through its imports, dynamic imports and
assets. It writes a private generated module for the service-worker build,
including the anonymous JavaScript chunks; a filename search for `duckdb`
would miss them. The sorted content-named paths determine the cache identity,
not the site's build date. A deploy with those same paths keeps the engine.

The service worker answers those same-origin assets from this cache first and
keeps successful complete responses after their first real request. It does not
prefetch the engine. Activation drops older engine caches, while the retirement
switch clears this cache with the other project-owned caches. Cache-storage
failure leaves the network response usable. Ledger files and the off-origin
Parquet add-on do not enter this cache. The browser test updates the real worker
while leaving engine files unchanged, with HTTP caching disabled, and requires
no repeated engine download and successful offline reads.

**None of it is first-load.** `ledger.ts` reaches the engine only through a
dynamic `import()`, and the engine reaches its package, its wasm and its worker
the same way. `frontend/scripts/bundle-gate.mjs` holds that: it follows every
static import from each page's own module, and fails when a file on that path
carries the package's name or the name of its wasm or its worker. It names the
file, not the page.

Checked 2026-09-28 against a build with deliberate static imports of the
package and its wasm, and a `slice()` call from the front page, reverted afterwards. That build broke in its prerender (next paragraph), so the gate
read the browser output the break leaves whole. It failed on two files - the chunk
holding the package, and a one-line chunk holding the wasm's address - and neither
is on the front page's static path. Neither is a page's own module either, so the
gate as it stood before this change, which read only those, would have passed the
same build.

**A static import of the package breaks the build before the gate runs.** In the
prerender the package resolves to its Node build, which mistakes the prerender's
worker thread for its own and throws `TypeError: Cannot destructure property 'mod'
of 'R.workerData' as it is undefined` from `duckdb-node.cjs`. The message names
neither the page nor the rule, so this paragraph is where a search for it lands.

**The worker starts from a `blob:` bootstrap** that imports the same-origin worker
file by absolute URL. A worker started from a same-origin URL takes its policy from
its own response headers, and Pages sends none, so it would run with no
`connect-src` at all; a `blob:` worker inherits the page's policy. Measured
2026-09-28 on the built archive page in Chromium: a `blob:` worker's fetch to a
third-party host was refused under `connect-src`, and its fetch to the site's own
origin answered 200.

**At build time** the engine's Node half loads the package's blocking Node build
and reads its wasm from the installed package. The build's name is held in a
variable the browser bundler cannot follow, so the Node half's own few lines ride
in the browser's engine chunk - 2,287 bytes with both halves - and none of the
Node build does.

## Where the parquet reader comes from

**The engine downloads it, the way DuckDB-Wasm does on any site.** The engine
links only DuckDB's core functions, so it fetches the parquet add-on -
`<repository>/v<DuckDB version>/wasm_eh/parquet.duckdb_extension.wasm`,
3,218,307 bytes for DuckDB 1.5.4 and 522,051 with brotli - and it checks the
add-on's signature before loading it. In a browser, `engine.ts` asks for it with
`LOAD parquet` as soon as the engine starts and does not wait, so the download
runs while data files arrive; the worker answers in order, so a query over
parquet still waits for it. In Node the first query over parquet asks.
`<repository>` is
`ledger.engine_extension_repository` in `config/idhazh.json`, DuckDB's own host by
default. `engine.ts` tells the engine that address with `SET
custom_extension_repository`, and the page's `connect-src` admits its origin
through `engineOrigins()` in `frontend/asset-base.js`, so one edit moves both.
This is normal DuckDB-Wasm behaviour, and the site
allows it.

Measured 2026-09-28 with a throwaway page that starts the engine the way
`engine.ts` does and reads the fixture's month file, once under the site's shipped
policy and once with the add-on's origin added:

| # | Browser | Shipped policy | With the add-on's origin |
| --- | --- | --- | --- |
| 1 | Chromium 151 | Refused: the add-on request failed `csp` | 3 rows x 35 columns |
| 2 | Edge 154 | Refused the same way | 3 rows x 35 columns |

Firefox was not run: the test tool's own Firefox build was not installed. Told
another address, the engine asked for
`<that address>/v1.5.4/wasm_eh/parquet.duckdb_extension.wasm`, so a mirror serves
that layout. Pointed at a file on disk instead of an address, the Node half waits
for ever rather than failing, so a mirror is an `https://` address, never a path.

**No test downloads the add-on.** `frontend/scripts/setup-duckdb.ts` prepares
the one cache all worktrees share under the user's home directory:
`.duckdb/extensions/<host>/<runtime version>/<platform>/`. It derives the runtime
version and platform from the installed engine, not from a second version pin.
Playwright's global setup checks that file without downloading. The shared
browser context fixture answers the worker's add-on request from the same bytes.
Tests of HTTP caching use their own local add-on host, because a routed context
disables HTTP caching.

CI restores a cache named by the installed package, runtime and platform before
any frontend test or build. A miss runs the explicit setup command. See the
[gate commands](../../how-to/run-the-gates.md#the-frontend-gates).

## Design rationale

**The door is split so a Node test can load its logic.** The states, the index
guard, the address, the page keeper and the query sit in modules that import
nothing tied to one environment and take a byte source and an engine as
arguments. `ledger.ts` binds the published site, which needs `$app/paths`;
`ledger-disk.ts` binds the disk under `$lib/server/`, where SvelteKit refuses a
browser import. So `frontend/tests/ledger-door.spec.ts` drives the real reader
over recorded responses and over the disk, with no browser or network download.
The engine it drives takes each
buffer the way a browser's engine does, leaving the caller's copy empty, because
the Node engine copies instead and would hide a door that handed one buffer over
twice.

**A page keeps names, not bytes.** Keeping each file's bytes and handing them to
the engine again for every slice is the smaller change, and it fails only in a
browser: the browser's engine takes a registered buffer and leaves the page's copy
empty, so the second slice would hand it an empty file, while the Node engine
copies and every Node test would pass. Weighed and refused on 2026-09-29.

**No retry after a deploy.** A kept index that names a file the deploy re-packed
or removed answers `unreachable` rather than reading the indexes again and
retrying once. The retry is about twenty lines, and it would move a page's first
and newest day under panels already drawn. It is the move if an open tab is ever
seen answering `unreachable` after a deploy; nothing has shown one yet.

**A year file is read by byte range, and a day or month file is fetched whole.**
A year file holds twelve months, so fetching it whole to draw one month pays for
eleven nobody asked for: about twelve times the month's own file. A day file is
small. A month file read by byte range drew sooner on the slow link measured, 9.4
seconds against 15.1, but it asks for 12 round trips where its whole fetch asks
for one, and no faster link has been measured. Reading by range needs nothing the
engine does not already ship, so it adds no dependency.

**Each read of a year file has an address of its own, and pays for it.** A deploy
gives every file a new ETag, and at an address where the browser holds part of a
year file a read can be sent the whole file, about twelve times what the month's
own file costs. Keeping the year file registered for the page, to spare a second
read its bytes, would bring that back.

**The add-on comes from DuckDB's host, not ours.** It is what every site running
this engine does, and it keeps 3.2 MB off the site and a download step out of the
build. What it costs is one more origin in `connect-src`, and the engine's
signature check is what makes that origin safe to admit. Serving a copy from this
site, checked against a digest in `config/`, with the native engine for the Node
half, was the alternative weighed on 2026-09-28 and not taken.

**Files are read by column name.** A day written before a column existed reads
that column as null. A column no file in the span holds reads as null in every
row, which is the same answer, and the console names the column, because a name
nobody wrote would otherwise look exactly like a reading nobody took.

**Rows stay in file order without `ORDER BY ALL`.** Compacted files are already
ordered by day and `filesFor()` / `panelHandoff` list files chronologically, and
panel reducers sort their own plotted keys. Sorting every slice across all
requested columns added full-width sort work to every DuckDB-Wasm query with no
consumer needing it.

**Cached per-file schemas replace per-slice `DESCRIBE`.** Multiple panels on a
console route read the same held Parquet files with different column subsets.
Caching top-level column sets per `(path, version)` in `pageKeeper` (read in one
`parquet_schema(...)` batch for unseen files) removes a separate schema query
from every repeat slice while keeping absent-column null projection and console
warnings intact.

**Versioned archive Parquet files use standard HTTP caching.** Compact archive
files are immutable once written and addressed with `?v=<rows>-<bytes>`, so
`compactBytes()` sends `cache: 'default'` on `.parquet` data reads to reuse the
browser HTTP cache while keeping `cache: 'no-store'` on mutable compact index
JSON files and `liveBytes()` snapshots.

**An integer comes back as a `number`, or not at all.** The engine hands a 64-bit
integer back as a `BigInt`; one outside the range a `number` holds exactly is
refused by name, and the slice is `unreachable`, because a rounded count is a
wrong count nobody can see.

**A span that starts before a ledger began is cut, and the answer names the day
it starts from.** Ledgers start, pause, resume and stop, so a day before a
ledger's first day is outside the ledger, not a file it lost. The design this
replaced gave two answers for one fact: the Data explorer cut such a span, while
a panel slice answered `unreachable` and each caller clamped its span to the
reach's first day, so a new panel that forgot to clamp drew a fault for every
young ledger. Refusing such a span as a request error was weighed too; it turns
a normal state into an error that every caller must avoid by reading the reach
first. The cut moves only the start, and only later: the span's end stays where
the caller put it: a ledger's first day never moves a window. Fowler, 2026-10-05.

**How far a ledger is packed is the newest day any index names.** The packing
moves a closed month's days out of `daily.json`, so `daily.json` can name no day
while `monthly.json` names a month. Read from `daily.json` alone, such a ledger
answered `quiet` with no `through`, as if nothing were packed. The door reads the
other two indexes only then, so a short span still reads one index. Fowler,
2026-10-05.

**A console route reads exactly its window, and the reach says where a record's
rows stop.** The build-time reader used to count its span back from the newest
packed day and, when the newest packed days held no row, read further back until
it found some, so a record that stopped writing still drew its last rows and its
window moved into the past. Every window now ends on the site's newest published
day, and the reader asks the door for that window
and nothing earlier. Where the rows stop is a fact the indexes already hold, so
the reach names it as `lastRows` and no day before the window is read. It is a
period, not always a day: once a record's last rows are packed into a month or a
year, the index knows only that month or year.

## See also

- [how-the-query-door-answers-a-written-question.md](how-the-query-door-answers-a-written-question.md) - the Data explorer page entry point.
- [../../concepts/console-design/how-a-console-chart-gets-its-data.md](../../concepts/console-design/how-a-console-chart-gets-its-data.md) - the seven rules a panel's data obeys.
- [../contracts/schemas.md](../contracts/schemas.md) - the hand copy of the index shapes and the test that binds it.
- [../../reference/benchmarks/what-a-month-out-of-a-year-file-costs.md](../../reference/benchmarks/what-a-month-out-of-a-year-file-costs.md) - what one month read by byte range out of a year file costs, read once, read again on one page, and across a deploy.
- [../../reference/site-weight.md](../../reference/site-weight.md#optional-assets) - deployed size, lazy downloads and cache assumptions.
- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - the bundle gate that keeps the engine off the first load.
