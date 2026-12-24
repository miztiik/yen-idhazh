# Discovering native feed-health inputs

**Last Updated**: 2026-12-24

How does the TypeScript planner find existing health observations without
walking the ledger tree or copying rows into another state file?

## One history, named inputs

The planner's health observations stay in
`state/raw/feed-ingest-plan/feed-health-state/` and
`state/compact/feed-ingest-plan/feed-health-state/`. Readers retain original
native rows, versions and writer identities. There is no separate
current-history snapshot.

[`resolveHealthDays`](../../../services/feed-ingest-plan/src/read-ledger-history/resolve-health-days.ts)
reads that ledger's three compact indexes and the `PublicationInventory`
document, `frontend/public/publication.json`. Inventory entries name exact raw
health files, not copies of health records. No stage registers new ones now, so
discovery also lists the named raw folder for today and for each closed
request-report day. The small TypeScript publication projections are checked
against the Python declarations in the existing contract binding test.

The result contains the chosen days, their raw file names and notices. No file
glob, tree walk, new index, inventory write, receipt write or publisher change
is part of discovery.

## Native selection and precedence

For each chosen day the reader takes the yearly compact file, else the monthly
one, else the daily one, and adds the raw files still in that day's folder.
Same-listener current health receipts remain the existing caller's
responsibility, not another discovery store.

Day selection is more specific than "days with a row", matching
`ledger_files.held_days` on the Python side. Raw dates come from the inventory,
the recent folder listing and hand-named days. A compact entry with rows
contributes every calendar day it covers up to today, including dates with no
health rows. The planner takes the newest dates of that union, one more than the
wider of the lifecycle and reliability windows; it does not replace them with a
count of row-bearing dates. A gap in raw dates does not become a new empty day.

## Completeness remains explicit

A publication entry proves that a named file was recorded. It does not prove
that every writer of that day registered its files. Missing inventory, refused
indexes or periods, lost days and the period limit produce named notices, and
any health notice marks the history as gapped. An empty result is not proof
that a feed has no older observations. Days after the captured UTC clock are not
read, and a hand-named future day is an input error.

## Design rationale

The TypeScript planner's permanent retirement authority is the existing source
registry, `config/sources.json`, through `status: retired` and `retired_on`,
not the native retirement ledger. It adds no retirement-file discovery or
scanning, no other index or row store and no new publication-inventory purpose,
and it deletes or rewrites no historical Python ledger file.

Keep discovery and recorded facts separate. Compact indexes say which periods
hold days, and health discovery stays bounded by its named inputs. Input
discovery must not silently change which days the reader selects.

## See also

- [Feed harvesting](feed-harvesting.md) - source-registry lifecycle before requests.
- [Planner runner](feed-plan-runner.md) - API composition and named evidence.
- [Ledger compaction](../publishing/ledger-compaction.md) - native index and tier rules.
- [Publication](../publishing/committing.md) - exact writes and fresh-main recovery.
