# What stops a broken day being published

**Last Updated**: 2026-12-19

Digest Publisher and vector backfill call the same native gate before
delivering a changed day. The gate reads the staged bytes, not the producer's
in-memory result. This checks every story, including those the reader fetches
after the page's initial preview.

## What the named-day gate reads

`checkDigestDay` opens one named UTC day from the candidate's digest root. It
refuses unreadable files, oversized payloads, malformed UTF-8 or JSON, and
payloads that do not match `DigestDay`. For a readable JSON object it also
passes the original bytes to the site's `stage-publication.mjs --project-day`
entry point and checks the result against `DigestView`. Reporting both
failures distinguishes invalid stored data from a broken reader projection.
The same real projector handles historical and current label layouts.

The gate checks that every named chart exists, no chart is named by two
stories, and no chart in that day is unclaimed. It also refuses configured
canary IDs and a day that planned stories but neither published nor failed
any. A genuinely quiet day remains valid.

If `console/band.json` is present, the gate reads and validates its bytes
through `ConsoleBand`. A console directory with no band is invalid; a tree
without a console directory does not require the file. The gate opens no
console month shards and never scans the archive.

## What happens on failure

Bad data returns `invalid` with named faults. An invalid checker configuration,
unavailable projector, or exhausted validation deadline returns
`misconfigured`. Cancellation stops the projector. The checker never writes
ledger rows, changes the checkout, or carries delivery authority.

The first Publisher candidate must also pass the built-site size and Parquet
column checks. A retry rechecks its rebuilt day against the new base. The
final site build uses only inputs from the confirmed published revision.
[Run the gates](../../how-to/run-the-gates.md) explains the separate site check
and how to select a historical case.

## Design rationale

The gate uses the existing staging projector rather than a second projection.
It reads only the named day and band because archive growth does not change
the question of whether a candidate is safe to publish. The gate reports
faults only; planned and published counts come from `run.json` and the day
file, not a second ledger produced by validation.

## See also

- [Frontend publication](frontend.md) - why a build alone cannot check every story.
- [Workflow reference](../../reference/github-actions.md) - when the gates run.
