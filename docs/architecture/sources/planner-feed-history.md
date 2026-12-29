# Feed history used by the TypeScript planner

**Last Updated**: 2026-12-29

Which saved observations can change feed rest and measured reliability?
The isolated planner reads required `feed-health-state` fields from intact
stored files, independently of their row-version dates, and its
planner-owned `discovered-articles` ledger. The older `seen` ledger
is not the planner's discovery source.
The global `feed-health` ledger and public health JSON remain separate
and keep their own formats.

## Named evidence and independent windows

Discovery reads the configured `discovered_articles.lookback_days` of prior
UTC days plus today. It retains the earliest known timestamp by canonical URL;
another feed or fetch cannot renew an article's age.

Service settings name bounded UTC days and optional complete raw-file lists.
Before the first fetch, the planner resolves represented health days from the
site publisher's `frontend/public/publication.json` and the gardener's existing
compact-period indexes. It reads only the named periods needed by the configured
lookback, within `health_period_limit`. These files choose represented dates;
native planner membership uses the exact local UTC-day directories and compact
Parquet paths, not raw-day indexes or Git history.
`discovered_files` names extra existing discovered-article Parquet files by
path; it does not create another ledger. The normal history read comes from
the configured UTC-day window, and this list is empty by default.
For example:

```json
{
  "discovered_files": [
    "state/raw/feed-ingest-plan/discovered-articles/2026/10/27/<uuid>.parquet"
  ]
}
```

The exact windows, units and skip rules are
[Table L](../../reference/feed-planner-ledgers.md#l-lookback-summaries).
Lifecycle and reliability share the validated health input, not each other's
window setting. Each calculation validates only its required columns under the
[field-read contract](../../reference/feed-planner-ledgers.md#field-based-health-history).
The request report uses closed calendar days instead. Its additional files are
loaded into the same execution input before fetching, but its totals are
calculated only when a response needs them. Missing report-only evidence never
prevents feed or article work.

Native represented membership is not limited to row-bearing dates. A daily
compact entry contributes its date only when it has rows. A nonempty month
or year contributes every calendar day in its declared cover, including
covered days with no feed row. January 31 can therefore be in the window
when January's only saved read was on January 1. This does not invent a
logical feed check or pad days outside named evidence. Known-empty daily
entries remain outside lifecycle/reliability membership.

One execution loads and validates health, discovery, publication exclusions,
settled failures and time-limited selections by other runs before its first
source request.
It retains those records in its live document state. Directory membership and
native file reads are shared within that capture. Later stages use the retained
records; edits, additions and removals on disk cannot change their decisions.
Current sightings and completed work remain separate from the saved baseline.
Another execution loads its own input, including any newly available files.

The initial checkout obtains code and the required saved raw/compact files at
one ref. Workflow preparation does not fetch newer history or expand the checkout.
Application startup and history computation invoke no Git or remote Git data API.
The supplied input directory is the file authority; readers do not prove
an arbitrary commit or reject a regular file because it is untracked. The current
UTC day and the next day are captured for supported boundary adjustments. A run
applies actual current work at selection and finish without reopening history.
The age clock remains separate from this feedback clock.
New parsed batches retain the existing `history_rows` field as an empty list;
historical rows need not satisfy the current full-row format to cross a stage.
Selection reads current field-based evidence instead of that saved list.

## Raw and compact copies

The digest publisher
([`record-published-rows.ts`](../../../backend/digest-publication/src/record-published-rows.ts))
writes recent `published` rows under
`state/raw/published/YYYY/MM/DD/`. For a UTC day not covered by the compact
indexes, the planner reads the completed Parquet files in that day's folder
directly. It needs no raw `index.json` and does not wait for compaction. A
missing raw folder is missing evidence, not a known-empty day. Compact
coverage and explicit `published_days` inputs keep their existing precedence.
The planner reads these days over `collect.published_window_days`, the window
the publication step reads
([why](freshness.md#the-planner-and-the-publication-step-read-one-published-window)),
so on a ledger younger than that window most days are missing evidence, and a
missing day never refuses planning.

The current planner family reads late raw rows beside the selected compact
period. Identical representations count once. Distinct attempts retain their
actual request spend. This exception does not alter other families'
compact-first precedence or generic writer identities.

Logical feed-read settlement still prefers a productive outcome and then a
definitely later recorded check. Rest skips do not enter the
reliability denominator. Captured rolling fractions are never summed.
Current producers save only `reliability.success_fraction` and
`reliability.production_factor` downward to three decimal places:
21 productive reads out of 22 save `0.954`. The factor applies the configured
floor to the original fraction before truncation, so a floor of `0.5005`
can save numeric `0.5`. JSON numbers do not retain trailing zeros.
Both values come from the original integer counts; article-pass rates,
selection scores and semantic similarity retain their own precision.
No general precision setting is introduced. Current health writers use
`2026-12-28`. Historical raw and compact files with other valid row-version
dates remain usable when their required fields validate. Readers verify the
supported file envelope, registered ledger, named membership, raw filename
identity and canonical digest over every stored column before projection. Extra
columns do not affect a calculation, but remain part of that integrity check.
Required-field gaps are partial evidence, not a migration or a failed planning
request. Full-row reads, new writes, compaction, publication and current-run
delivery still require the complete current row schema and stamp. The Gardener
leaves an older-version raw file in place and counts it in its day's
`set_aside` ([compaction](../publishing/ledger-compaction.md)); health history
reads that file itself, so the count is not a history gap. Live
telemetry omits a valid file with the current envelope but a historical row
stamp, reports that path and preserves a per-day data gap. The expected format
omission does not make the workflow a `partial_failure`; corrupt current files
and other unexpected read faults still do.
Discovery and selected output use the `2026-11-04` resource-address identity
format, which retains queries under the
[native URL rule](../contracts/identity.md#typescript-resource-addresses).
Older discovery and selected formats are refused under the existing current-only
full-row rule. They are not rehashed, aliased or rewritten. This identity change
does not restrict independently usable historical health fields.
Current rejected-article rows use `2026-11-04` and require a non-null
[captured candidate UUID](../contracts/identity.md#typescript-captured-article-inputs).
Their logical key remains run, attempt and candidate. Full-row reads and
compaction refuse the former nullable digest format; they do not fill missing
identity or reinterpret it as an address.
Retired outcome or check-result values are gaps for those fields only.
Valid request counters and supported saved calculations remain independently
usable; removed robots counters are not required for request completeness.
No historical file or index is rewritten, deleted or null-filled by a read.
Compaction preserves saved values rather than rounding them again.
Uncertain time order remains uncertain under
[the recorded-instant contract](../contracts/recorded-instants.md).

## Missing and refused evidence

Missing, known-empty, lost and corrupt evidence are different states. Typed
schema, native-format, index and filesystem refusals produce short body-free
gap diagnostics and incomplete coverage. Valid sibling files remain usable.
Unexpected programming errors propagate rather than becoming an empty day.

Discovery reads the three registered compact indexes for coverage, not file
membership. A recorded lost day inside the lookback prevents an absence
claim without discarding readable sightings from other days.

The [raw-day membership contract](../../reference/feed-planner-ledgers.md#raw-day-membership)
defines empty membership and missing references. A live capture retains its
missing-file diagnostics; adding a file later cannot heal the running execution.

No logical feed evidence means unknown lifecycle and unavailable reliability.
Partial history does not become perfect health. Current work does not turn
an unverified earlier day into a measured zero.
An unrelated missing or changed column cannot remove a valid feed check or
article-admission count. Required-field gaps remain specific to their
calculation and endpoint. Invalid identity cannot be attributed and makes
that calculation incomplete for all configured feeds on the affected day.

Supported saved lifecycle and reliability calculations are read directly.
Only a missing or unusable calculation invokes bounded recovery of its own
required facts. Supported nulls and zeroes are retained. A missing unrelated
column or sibling file cannot erase a supported individual deadline.
Unknown availability alone does not block an active feed.
The [lifecycle contract](feed-availability.md) owns timed rest, recovery,
empty-feed reset and proven retirement.

## Curated retirement and external outcomes

Article technical admission is a separate derived fraction: admitted original
captures divided by admitted captures plus source-attributed article refusals.
Access, extraction, required fields and the minimum word count determine this
outcome. Age, content-policy, publication and selection losses do not change it.
Incomplete represented evidence or a zero denominator means unknown. Selection
records a numeric zero adjustment for unavailable history while preserving
the null observed fraction. A complete measured zero fraction still receives
the configured reliability-floor penalty.

Each live article capture settles its first known source outcome in memory.
Parsing consumes its held raw body; later selection uses the completed live
metadata rather than reopening a document or a request journal. A genuinely new
capture is separate work. Whole-plan work uses the same technical outcome rule.
Settlement uses its actual UTC day, independently of selection time.

A process restart starts a new execution. There is no journal, replay or saved
input set. Finalized-health ownership and write deduplication remain
process-local; retrying after a restart has no exactly-once output guarantee.

Only active configured feeds may fetch. The separate retired-source list
does not add live reads. A changed endpoint key cannot inherit the former
URL's reliability, rest or request spend.

Catalog retirement remains a curated source setting. The planner can also
save a proven retirement decision in its existing health ledger when both
configured recovery gates hold. It does not create another retirement store.

Publication-URL exclusions and settled-failure checks use genuine external
published and item-health evidence captured before fetching. Selected articles
are not publication evidence. They temporarily exclude an article when another
run's planning start is within `inputs.selected_articles_publish_timeout_hours`
of this run's captured UTC clock. The service setting defaults to 4 hours,
accepts 0 through 12, and 0 disables the read and skip. `selected-articles`
joins `plan-runs` on `(run_id, attempt)` across the UTC day at the window's
start and the current UTC day, reading each ledger once per distinct day
through the existing planner day reader. This run's own ID, including its
other attempts, is ignored; a selection without its matching run row holds
nothing. Outcomes do not extend the timeout. Missing or refused files retain
the day reader's logged gaps; unexpected errors fail planning.
Harvest and screening skip held keys as `SELECTED_BY_ANOTHER_RUN`, without
feed-failure attribution. Selection does not read publisher-exposure
counts or selected-metadata linkage. Curated publisher identity remains
metadata; current-run diversity counts use feed IDs and canonical website
keys, as [curation](feed-curation.md#current-score-and-exact-choice) defines.
Plan consumes a projection of `date`, `url_key`, `outcome` and `code` from
the shared item-health format. The [ledger's raw identity rule](../contracts/persistence.md#the-envelope-inside-the-file)
applies before projection, so a row remains valid when its source run is not
the filing run. Plan ignores `robots_denied`, `robots_unreachable` and
`summary_too_short` without rejecting their files; other configured same-day
earlier failures still exclude an article.

## Design rationale

Selection is time-limited so a run that dies cannot hide its articles for the
rest of the day or the publication lookback. The run's planning start is the
clock because it is already recorded and shared by every selected row of an
attempt; time spent planning reduces the remaining hold after commit. A later
run can still duplicate work when the two planning phases overlap or its
checkout predates the selection commit. The
[publish gate](../publishing/committing.md) handles that overlap without a lock.

Retaining validated records gives every stage the same input without copying
files or adding another saved catalog. Other runs can publish later without
changing that input. Actual completed work updates its own calculations once.
Rolling-window changes use only known entering and leaving contributions;
unsupported changes stay incomplete and do not relabel an old measurement's
dates. Live work pins its capture. Capacity expiry removes that execution's
retained batch references with its input, so an old reference fails explicitly
rather than reopening historical files.

Request reporting is independent of planning decisions. A damaged report-only
day must not prevent a feed fetch, a document parse or current-run request
accounting. Selection and explicit summaries calculate from the captured
request fields and actual current work, without new historical reads.

## See also

- [Ledger reference](../../reference/feed-planner-ledgers.md)
- [Feedback recording](../contracts/feed-ingest-feedback.md)
- [Curation](feed-curation.md)
- [Operator APIs](feed-operator-api.md)
