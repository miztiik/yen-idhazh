# What the Data explorer keeps and shares

**Last Updated**: 2026-12-08

Which data the Data explorer reads, keeps in this browser and carries in a shared address.

## Source data and Refresh

The route reads the ledger registry from `config/ledgers.json` at the committed
`ledger.archive_base_url`; an explicitly empty value uses site fixtures. When
`ledger.live_base_url` is set and fixture mode has not disabled remote reads,
the explorer also overlays uncompacted intraday Parquet snapshots from
`<ledger.live_base_url>/state/live/` (see [live telemetry snapshots](live-telemetry.md)).
Its panel ids are `data-explorer-ask`, `data-explorer-rows` and
`data-explorer-shape`.
[The workbench layout](../../concepts/console-design/how-the-data-explorer-shares-the-window.md)
owns their visible arrangement.

The route renders only in the browser. It uses the common `404.html` fallback,
with `prerender = false` and `ssr = false`; it has no separate generated HTML
file. Build-time configuration supplies knobs and the destination, not current
membership or ledger rows. Direct opens, bookmarks and reloads need no server-layout
payload: the universal console layout gets number formatting from the existing
`__UI_CONFIG__` build-time define, even when `console/band.json` is absent.
The browser fetches and validates the registry, indexes and
chosen files. The registry's [explicit consent](../contracts/ledger-registry.md#explorer-consent-and-its-runtime-catalog)
controls which ledgers the explorer offers and selects; it does not establish
whether data is available.

The SQL names the repository ledgers and local tables to query. UTC dates bound
only repository rows. Each ledger's
available-through day combines its compact indexes and any eligible uncompacted
live days strictly after `compact_through`. The shared source disclosure shows
the compact and provisional live spans and their UTC snapshot generation time.
Before an answer they are planned, not read. After Run they are the executed
answer's spans, excluding known lost days and independent of later edits to the
SQL or dates. A quiet answer can still cover dates; a refused or failed answer
does not substitute planned dates. When `state/live/index.json` returns `404`, the
page degrades cleanly to compact-only without errors. The written-question reader
owns the configured date reach, file and byte limits, and explicit repository
errors. `Refresh registry` in the source disclosure releases the page's immutable catalog, cached compact and live
indexes (`state/live/index.json`), registered compact and live files, and owned views
through `startAfresh()`, then fetches the registry again. Old results cannot
update the new session. Registry, compact index and live HTTP reads use
`cache: 'no-store'`, while immutable versioned compact Parquet files
(`?v=<rows>-<bytes>`) use `cache: 'default'`. It keeps the draft and dates and does
not run the question. The
[written-question reader](how-the-query-door-answers-a-written-question.md)
owns compact and live selection, limits and explicit source failures. No
repository error switches to a staged site copy.

Refresh drops every local import and names that removal in a notice. Import
the files again before running SQL that names them. Page disposal also releases
the files and views. It removes old browsing hints whose consent or entry has
gone, without silently substituting an example. A failed registry reports its
error and leaves an empty repository catalog: local-only questions and
expressions still run, but SQL naming unavailable repository tables fails.

## Browser questions

The reserved workbench names registry startup separately from running a
question. Before Run, the result stays idle, including when a link filled the
editor. While a question is running, Table names the query and Chart uses the
[shared waiting frame](../../concepts/console-design/how-a-console-chart-gets-its-data.md#6-a-panel-degrades-it-never-white-screens).
Switching tabs on a settled answer uses its held rows, without a new read.

Saved questions and recent runs stay in this browser. They are not committed
queries or shared server state. The configured saved-question and history caps
bound each list. If storage fails, the page says so and does not present Save or
History as working.

On ordinary entry, recent SQL and table hints can fill the editor, but the
dates begin with the mounted Console preset. Choosing a History entry or
opening a shared address can still supply an explicit custom span.

Examples come from `console.explorer_examples`. An example is offered only when
every ledger it names has consent in the validated registry. Choosing an example or saved question replaces the
SQL, table-browsing hint and span without running it. You can clear the loaded SQL
in the editor, but that does not restore the previous question or its settings.

The [date and reopening rules](../../how-to/query-a-ledger-from-the-console.md#share-or-keep-a-question)
apply equally to saved questions and History. Chart and column choices stay in
runtime memory; they are not part of a saved question or link. Local file
handles, schemas and bytes are never written to browser storage or a shared
address. A saved local question retains only SQL and the existing question
fields. Reopening it reports a missing table until its file is imported again;
it never creates placeholder rows.

## Shared addresses

An address is editor state, never an instruction to execute a query. The
`ledgers` parameter retains an older browsing hint, `days` names a preset, and `from`
with `end` names custom UTC dates. `q` holds compressed SQL. These are query
parameters, not a fragment.

When the plain ledger list would push the question past the request-target
limit, the link can store that same list with a `~` prefix and the existing
deflate-raw and base64url codec. Plain links still read unchanged. The reader
bounds the decoded list to the size of its registered names and ignores a
list it cannot read without dropping the question.

Unknown ledger names, unsupported presets, invalid dates and unreadable
compressed questions produce notices. Opening the address fills the editor and
waits for Run. SQL dependencies always take precedence over the legacy ledger
hint, including when it disagrees. A question too long for the measured link limit can still be
saved or run: its link carries only ledgers and dates, and the page provides
Copy question separately.

## Answer copies

Cells render as text, never as links, images or HTML. Copy as JSON preserves the
text cells; Copy as table puts each cell in a Markdown code span. There is no
spreadsheet download that could execute a cell as a formula. The answer table's
types, formatting and sorting belong to
[the console design](../../concepts/console-design.md#data-explorer-prints-the-engine-answer-as-written).

## Design rationale

**Formatting must reach the static fallback.** Server-layout data exists on
prerendered console routes but not on the explorer's fallback document. The
existing build-time UI configuration carries the same resolved number-format
settings without a runtime endpoint or another configuration copy.

**Search-engine behavior is not a delivery requirement.** The page exists to
answer an operator's questions over recorded data, not to serve a crawler.
Its raw fallback response need not carry a `noindex` tag. Do not generate a
separate route document or change the common fallback to satisfy that check.
Dated reader addresses use the same fallback, so changing it would affect
pages outside the console. Existing search hints do not guarantee exclusion
from search results and are not access controls. Maintainer ruling:
2026-10-09.

## See also

- [Live telemetry snapshots](live-telemetry.md) - intraday uncompacted snapshot builder, orphan branch and handoff rules.
- [Query a ledger](../../how-to/query-a-ledger-from-the-console.md) - operator steps.
- [Address-length measurement](../../reference/benchmarks/address-length-on-pages.md) - the current host limit.
- [Console payloads](console-payloads.md) - published pipeline output.
