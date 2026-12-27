# How the query door answers a written question

**Last Updated**: 2026-12-27

The Data explorer runs one operator-written, read-only DuckDB statement over the tables that SQL names. Repository tables use selected UTC days; local Parquet tables do not. The statement sees views, not repository addresses.

## SQL dependencies and local files

DuckDB-Wasm's native `getTableNames()` discovers dependencies before any repository
index or Parquet read. It handles joins, aliases, nested queries, common table
expressions and quoted identifiers. Existing owned views are dropped first:
the native parser expands existing views instead of returning their names.
All references must name a consented registry ledger or an imported local
table before metadata is read. Unknown and disabled names fail explicitly.
Native `json_serialize_sql()` also checks table schema and database prefixes:
`getTableNames()` alone discards those prefixes. Only the default `main`
schema and no explicit database prefix are accepted. EXPLAIN's wrapper is
removed for this syntax inspection, not for execution.
Saved ledger lists are compatibility hints, not query inputs. Expressions
without tables still run.

The file picker reads actual Parquet with the same engine. `local-tables.ts`
retains page-local File handles and inspected columns, never saved bytes.
It checks file sizes and aggregate retained size against
`console.explorer_max_fetch_bytes`, and count against
`console.explorer_max_files`, before reading the file. It reads only the
format markers before allocating the whole buffer. DuckDB inspects the schema;
missing markers, corrupt data, unreadable files and exceeded limits are errors.
Aliases are minted as `local_<counter>`, separate from registry names, which
cannot contain underscores. The original filename is display text only.

Local bytes enter the engine only for inspection or when SQL names that alias.
Each registration gets an engine-minted path. Temporary local views and files
are dropped even after a failed statement. Unreferenced imports are not
registered, so another user of the shared engine cannot discover retained
local files through views. One queue serializes parsing, inspection, execution
and cleanup. Local files need no registry, consent, indexes, packing metadata,
`covers` or date field. Local-only questions work when the registry is absent
or invalid. No upload, URL import, model call or file-byte persistence exists.

The Run preflight counts referenced local bytes and files together with the
repository candidates. The column rail independently preflights its one
browsed ledger; typing SQL does not trigger column-file reads. Its quoted table
name can be copied without changing SQL or running a question.

## Source and session

The explorer reads `config/ledgers.json` and compact output under `state/compact/` from the committed `ledger.archive_base_url` in `config/idhazh.json`. A nonempty value is its sole compact source, including recent packed days. An explicitly empty value chooses the site or local fixture source. A repository failure never falls back to a site copy. Ordinary [panel reads](how-the-query-door-answers-a-panel.md) keep their staged source.

When `ledger.live_base_url` is nonempty (and offline fixture mode has not disabled remote sources via empty `__ARCHIVE_BASE_URL__`), the explorer also creates a session-scoped live keeper (`liveBytes` in `fetched-bytes.ts`) rooted at `<live_base_url>/state/live/`. It fetches `state/live/index.json` once per session and reads uncompacted daily Parquet snapshots from `state/live/<prefix>/<YYYY>/<MM>/<DD>.parquet` using `cache: 'no-store'` and version token `<rows>-<bytes>-<sha256[:8]>`. `asset-base.js` adds `liveOrigins()` to `connect-src`. See [live telemetry snapshots](live-telemetry.md) for the publisher and branch layout.

The registry parser produces one immutable catalog per session. [Explorer consent](../contracts/ledger-registry.md#explorer-consent-and-its-runtime-catalog) controls both the offered names and every request. A registered name without consent is refused before its indexes are read. Consent does not promise packed data. Build-time publication membership does not decide production Explorer membership.

The site build derives pipeline-test table addresses from the Gardener's named
trial compaction declarations. Explorer offers a trial table only when the
runtime registry consents to its underlying ledger. The SQL name joins the
compact prefix with hyphens, for example
`"pipeline-tests-production-settings-summary-quality-evals"`. It reads only
that trial's indexes and Parquet, which retain the underlying ledger name.
Trial tables do not use production files or live snapshots. New packed trial
data is read directly from the repository; local fixture mode only sees the
trial files it was given.

Refresh fences old page results, ends the old reader session, drops its owned views and releases its compact and live files, imports and cached indexes (including `state/live/index.json`). It then fetches a fresh registry and starts a new reader. Registry, compact indexes, live manifest and live Parquet files use `cache: 'no-store'`; immutable versioned compact archive `.parquet?v=<rows>-<bytes>` files use `cache: 'default'` so the browser HTTP cache can reuse unchanged versions. Refresh may describe columns, but never runs the operator's SQL. Press Run explicitly.

Repository files (both compact and live) are fetched as buffers. The engine receives only names it minted for those buffers, never repository URLs. Source addresses come only from committed configuration, not fetched text or an environment destination.

## Compact selection, live overlay and failure

Each selected ledger reads its daily, monthly and yearly index from its validated registry prefix. All three absent means no packed record is available. A partial set, invalid JSON, unsupported shape, wrong ledger or wrong period is a named failure. A missing named Parquet file or a byte-length mismatch is also a failure, never a quiet answer. The browser console names the index or file. Retry with Refresh, then Run.

The [compact index](../contracts/persistence.md#what-an-index-entry-says) carries file membership and no-file coverage separately. If a reader refuses a newer stamp, reload the page to load the current reader before running the query again.

`filesFor()` chooses the coarsest packed file covering each UTC day, once: year, month, then day. It does not probe directories, list an API or discover raw writer files.

When a live keeper is active and the query references at least one repository ledger, the planner fetches and validates `state/live/index.json` through `readLiveIndex()` (`live-index.ts`, bound to `LiveIndexSchema` by `frontend/tests/live-telemetry.spec.ts`):

- HTTP `404` on `state/live/index.json` degrades cleanly to compact-only with zero warning (the live branch may not exist yet).
- Malformed JSON, an unsupported or newer stamp, schema violations or non-404 fetch errors log a `[ledger]` warning and report `unreachable` rather than hiding corruption.
- Compact always owns every day `<= compact_through`. Live owns only days `d` in `[from, to]` where `entry.rows > 0` and `(compact_through === null || d > compact_through)`, preventing duplicate rows when compaction advances before the live branch refreshes.
- A consented ledger with no compact folder yet (`compact_through === null`) answers queries and supplies its column schema from its live days instead of failing as `missing`.
- Non-zero `set_aside` counts on in-range live entries merge into the ledger's `gaps.setAside` so operators see skipped raw files on live days as well.

A wider month or year file is filtered on the UTC day each row was filed under: its `covers` cell, which bounds even a ledger without a `date` cell, or its `date` cell in a file that carries no `covers`, as a planner ledger's files do. Compact and live files join inside one view with `UNION ALL BY NAME`. A hole after the first named compact period is `day-missing`; an explicit empty or lost period is not a hole.

Days before a ledger's first available period (compact or live) are cut from that ledger's answer, not refused. A month starts on its first UTC day and a year on 1 January. The selected dates do not move. `cut` names each affected ledger and its first available day.

`through` is the newest day across compact indexes and eligible live days: a daily entry's day, a month's last UTC day, 31 December for a year, or the newest eligible live day strictly after `compact_through`. The answer's `readFrom` and `readTo` cover only ledgers that read at least one selected day, including live days. `SpanCost` and settled `AskResult` responses expose sorted unique `liveDays` and optional `liveGeneratedAt` so the UI displays a provisional live-data note. These bounds belong to the answer, not later editor changes.

## Views and columns

`createLedgerReader()` binds the catalog, compact source and optional live overlay. `question-reader.ts` discovers the SQL dependencies and `ask-reader.ts` prepares each repository view. Each engine tracks its owned views independently of the catalog. The question reader removes them before discovery and after execution, including failed execution. Calls, column descriptions and Refresh cleanup are serialized because the engine has one connection.

A selected ledger with no file in the span uses an empty view (`LIMIT 0`) over its newest available file across compact and live when another ledger supplies rows. A zero-row packed file can supply columns; an empty or lost coverage record supplies no file. A ledger with no compact or live file to supply that empty view is `missing`. When no referenced ledger has a file in the span and no local table is referenced, the answer is `quiet` without executing SQL after dependency discovery.

The column rail describes the one table being browsed, not the query's dependencies. For a repository ledger it prefers the newest available file across compact and live, even outside the dates, within the same preflight bounds. Columns belong to the ledger; dates bound repository answer rows. A ledger with neither compact nor live files lists no columns. Fetch or engine failures are named in the browser console. Local columns come from the already inspected file.

The repository `host-fingerprint` view omits the retired whole-job timer
after combining the selected compact and live files. Historical hardware,
model load and prompt counters remain selectable. Both the column rail and SQL
use this view, with no extra fetch or changes to the retained files.

The **Prompt throughput by machine kind** example uses the
[Hardware attribution rule](console-machine.md#what-may-not-be-pooled) before
grouping complete pairs by CPU. Its typed, zero-row union permits a host file
without historical prompt columns without adding an observation. Before Task
Performance packs a file, this exact built-in question uses an empty serving
view so historical pairs still answer. Partial indexes and missing named files
still fail; other questions keep the usual missing-table behavior.

## Limits and pricing

`console.explorer_max_files` is a positive integer, default 128 unique Parquet candidates per question. It becomes `ExplorerConfig.max_files` and `AskOptions.maxFiles`. Selection and pricing are shared by Run and the automatic column rail. Candidates include compact query files, eligible live daily files, and newest files needed for columns or empty views; duplicate paths count once. Preflight applies the file and byte limits before either path fetches Parquet.

Above the file limit the reader returns `too-many-files` with `files` and `max`. Above `console.explorer_max_fetch_bytes` it returns `over-ceiling`. The action line shows the refusal. Existing row, SQL-length and date limits remain. The default date reach is the current UTC day and the 364 days before it, controlled by `console.explorer_reach_days`.

`SpanCost` prices that candidate set and estimates the answer's UTC bounds. `FetchCost` counts files fetched for the call, their actual bytes, files already held, and elapsed milliseconds. A keeper holds registered repository files until Refresh or release. Local registrations last only for one inspection or question. Pricing is not proof that every selected day contains rows.

## Statement wraps

`statement.ts` rejects multiple statements, an unsupported first word and SQL beyond the character limit. It permits `SELECT`, `WITH`, `DESCRIBE`, `SUMMARIZE` and `EXPLAIN`. This is a courtesy refusal, not the trust boundary.

The engine describes the statement before running it. Most statements run inside:

```sql
SELECT COLUMNS(*)::VARCHAR FROM (
<operator statement>
) LIMIT <max rows + 1>
```

Separate lines protect the closing bracket from a trailing SQL comment. `EXPLAIN` runs without the wrap. Cells return as text with the engine's spelling, including dates, decimals, lists and structs. The answer reports when its row limit clipped rows.

The browser content policy applies to the engine worker. The boundary test uses the shipped directives and proves that a query cannot fetch an unlisted origin. Only `engine.ts` imports DuckDB-Wasm.

## Missing records and answers

`unreachable.ledger` names the ledger, or is null for engine startup failure. `at` names the selected day associated with the failed file or index. `fault` distinguishes an index, named file, day gap or engine failure; it is null for other failures such as a byte mismatch.

An answer with no matching rows is `quiet`, with described columns when SQL ran. `ok` and `quiet` carry `gaps`: lost UTC days and files set aside unread, per ledger. A lost day is not a zero-row day. A span of lost days is quiet but still reports the loss. Set-aside notes name the registered raw folder for a person to inspect; the browser does not fetch it.

The date chart breaks its line at lost days within the answer's bounds. It does not extend those bounds or add every unobserved day. For multiple ledgers it uses their combined lost-day evidence because an arbitrary SQL row does not identify its source ledger.

## Date range and address

Native `From (UTC)` and `To (UTC)` inputs use the configured reach. Presets end on the current UTC day. A link carries either `days`, or custom `from` and `end`, and never runs SQL.

Invalid, reversed or out-of-reach dates produce a notice and reset to a supported window. Saved questions and History use the same date checks; an invalid entry is dropped with a console message. [Explorer state](data-explorer-state.md) owns browser storage and sharing.

## Design rationale

**Trial tables reuse compact files, not a second registry.** The same ownership
that tells Gardener where a trial packs determines its Explorer address. The
query name separates the trial from production without changing the saved
file's ledger identity or copying trial rows into the site. Adding a trial
declaration requires a site build to offer the new name, not to read its next
packed period.

**One direct compact source makes existing pages see new records.** A site's compiled publication list and staged files cannot reveal a newly consented ledger or newly packed data without rebuilding. The existing committed repository origin and three indexes already identify the required files. Using them directly removes that build dependency without a new manifest, directory API, raw discovery or runtime server. This is the section 4 exception in `CLAUDE.md`; static publication, sanitization and operator-controlled destinations remain boundaries. The trade-off is packing delay and explicit repository failures, not silent stale answers. HTTP no-store avoids local cache reuse but does not promise immediate propagation through every origin cache.

**File limits cover automatic reads too.** The same preflight bounds Run and a browsed ledger's columns independently, including empty views. The newest column source may add a candidate outside the query dates. Counting it is conservative. Local files share the existing limits rather than adding another configuration or persisted shape.

**Use the engine's parser and temporary registrations.** The shipped engine
already discovers SQL references; a second parser would add download weight
and another SQL vocabulary to maintain. Keeping local File handles instead of
registered engine files prevents shared-engine views from exposing a retained
import. The cost is reading a referenced local file again on each Run. These
are completed capabilities, not two flag-selected implementations; no
development flag or new persisted contract is needed.

**Keep real fixtures and the existing browser journey.** The feed fixtures use the TypeScript row contracts and the real Parquet writer; native DuckDB supplies an independent column reading. The existing journey changes only its generated repository after the site build, then proves that Refresh offers a new runtime name and an explicit Run returns its rows. Same-size replacement and removed-view cases stay in lower-tier tests. No new browser inventory is needed.

**Calendar bounds belong to the answer.** A selected window can begin before a ledger or end after it stopped. One combined calendar span avoids counting overlapping dates once per ledger. Carrying actual bounds with the answer prevents later date edits from changing what the prior run claims to have read.

## See also

- [Live telemetry snapshots](live-telemetry.md) - intraday uncompacted Parquet snapshot builder, orphan branch and handoff precedence.
- [How the query door answers a panel](how-the-query-door-answers-a-panel.md) - unchanged staged-panel delivery.
- [Contract schemas](../contracts/schemas.md) - persisted payload ownership and binding tests.
- [Query a ledger](../../how-to/query-a-ledger-from-the-console.md) - operator steps.
