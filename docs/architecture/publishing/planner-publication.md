# Planner data in the published site

**Last Updated**: 2026-12-25

Which planner table files may a site build publish?

Only current native planner formats are published. Older planner files remain
in the repository but are not copied into the built site as current data.
This does not change any other ledger family's format or historical reader.

## Admission before copying

The frontend publication stage first reads its existing consented ledger
indexes and configured publication window. The native TypeScript reader checks
only the named planner compact files in that copy.

An unsupported planner envelope or row stamp produces a body-free refusal
warning. The generated copy removes those files from `entries` and records
their periods in `coverage`: a day is lost; a month or year names every
covered day as unavailable. Counts describe only
published files, not measured reads. The source Parquet files, their counts and
committed indexes are unchanged. Unavailable coverage is not a measured zero
or a quiet period. Queries and automatic column reads do not fetch refused files.

A current-format file with corrupt bytes, invalid rows or an unsafe path still
fails the build. There is no old-format decoder, migration or success-shaped
fallback.

## The final column check

CI's built-site check,
[`check-built-site.ts`](../../../tools/check-publication/src/check-built-site.ts),
checks the published Parquet columns of the built site. It delegates planner
files to the TypeScript planner-file validator. The HTTP operator API is not
part of this check.

The gate remains strict. Export admission prevents old incompatible files from
being presented as current published data, rather than weakening the final
validation rule.

## Design rationale

The planner's native schema is the single authority at both publication
boundaries. Reusing the existing Bun and Parquet runtime adds a bounded read
of the named planner publication files, with no new library or server. A refusal
is shown as unavailable coverage instead of deleting history or accepting an
older format.

## See also

- [Planner ledger formats](../../reference/feed-planner-ledgers.md)
- [Published frontend](frontend.md)
- [Final data delivery](committing.md)
