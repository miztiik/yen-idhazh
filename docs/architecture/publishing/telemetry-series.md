# Telemetry series

**Last Updated**: 2026-12-24

Where do Pipelines' interactive measurements come from?

Pipelines asks the native item-health ledger for the columns and UTC days its
panels draw. The query door reads the published native parquet files and their
indexes. It does not fetch monthly CSV copies.

The former `frontend/public/telemetry/` and `frontend/public/run-timeline/`
trees, their producers and row contracts have been retired. The Digest
Publisher still writes native day metrics and the standing console band;
source health is written only when its fold is run by hand.
Nothing under `state/` was deleted by this retirement.

## Native retention

`config/gardener/compact-item-health.json` owns native item-health retention.
Compaction packs the original rows losslessly into day, month and year files.
The console's 366-day read is a floor checked against that declaration, and the
yearly expiry is 36 calendar months after year-end. No derived summary ledger or
public month copy sits between a reader and these native files.

## Older readers and bands

Shared legacy chart types and their native row parser remain until the last
route stops importing them. Keeping those read-only helpers does not restore
a public producer.

New console bands omit `months`. A before-validation migration copies an older
band without that one retired field. It leaves the caller's payload unchanged,
preserves settings and checker movement facts, and still refuses every other
unknown key. Delete the migration when no committed band carries `months`.

## See also

- [console-payloads.md](console-payloads.md) - retained published shapes.
- [run-timeline.md](run-timeline.md) - native clock arithmetic.
- [../contracts/state-ledgers.md](../contracts/state-ledgers.md) - source ledgers.
