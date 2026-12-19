# Feed article partitioning

**Last Updated**: 2026-12-11

How are chosen articles assigned to workers without changing the selection?
Partitioning consumes one validated selected batch and returns the same
content and ranks with zero-based worker assignments.

## Current-run construction

The selected batch is server-owned and complete. Duplicate URLs, missing
content, invalid ranks, mismatched execution facts and invalid work values
fail before packing. No file path or caller article list replaces it.
Selection and partition HTTP rows use the strict
[article identity projection](../contracts/identity.md#typescript-resource-addresses).
Native batches and stored files keep `url_key`; public metadata uses
`article_id` and retains every other selected field without article text.

The work estimate is explicit evidence when supplied, otherwise extracted
full-body `word_count`, never the retained-paragraph count. Words are a work
proxy, not a measured execution duration. Assignment carries the exact selected
identities, original sanitized text, both required `word_count` and
`substance_word_count`, ranks and scores without recalculation. A measured
zero retained count remains zero and cannot exceed the raw count.
Known signed timing or null/`unavailable` timing, zero unknown-age recency,
the required UTC policy cutoff and publication provenance stay unchanged.
Publisher metadata and all five finite signed score adjustments also stay
unchanged. Partition neither backfills nor reranks.

## Allocation and persistence

`config/feed-ingest-plan.json` supplies strategy, worker size and worker bounds.
Its `partition.enabled` boolean defaults to true. When false, the planner
keeps article selection and persistence but bypasses worker assignment.
The report labels supplied worker counts and strategies as ignored in this mode,
not as effective overrides.
The planner owns the worker count. A request that names none gets one worker
per `partition.shard_size` selected articles, never fewer than
`partition.min_shards` or more than `partition.max_shards`: the selected count
divided by the shard size, rounded up, then held between the two bounds. The
empty selection of a completed run still gets the minimum, so its matrix is not
empty. A request that names a count still wins within those bounds, and a count
outside them fails before work. `plan-runs` records the
count the partition used as `dispatch_count`.
The committed maximum is sixteen workers, up from eight; the size remains five
articles. Thus forty selected articles dispatch eight workers, forty-one dispatch
nine, and the default hundred-article batch reaches sixteen. These are allocation
counts, not duration or queue-time promises.
`bin-pack` greedily places larger work on the least-loaded worker;
`round-robin` distributes in selected order; `none` uses one worker.
Assignments retain the original selected order and rank.

`persist-selected-articles` uses the same partitioned population for strict
metadata Parquet and the selected-text artifact. It does not reselect,
reconstruct content from history or create a separate dispatch ledger.
The digest form of that artifact also carries each article's feed `tier`,
read from the configured feed, and its digest `item_id`, derived from the
article identity. Neither is a committed column; the
[ledger reference](../../reference/feed-planner-ledgers.md#b-selected-articles)
lists both.
Empty selection has explicit empty metadata and an actual empty artifact.
The combined summary's
[optional readable URLs](feed-plan-runner.md#entry-points-and-controls) use
these same assignments, including null worker assignments when partitioning is
disabled. The option does not change packing or persistence.

## Named history and proof

Current planner readers accept only the declared current five-ledger formats.
Metadata and artifact must agree on execution, attempt, date, identities,
order, both counts, timing, ranks, scores and assignments. Native verification also checks schema,
footer and canonical digest. A missing selected file cannot stand in for a
verified empty result.

Compaction retains each original execution and attempt, using the declared
row key rather than generic work-unit identity. See
[planning completion](feed-ingest-audit.md#compaction-safe-attempt-proof).
The digest workers and assembly read the selected-text artifact directly, with
no checksum, commit, attempt or stored plan compared between jobs; see
[Content refresh](../../reference/github-actions.md#content-refresh).
Before model startup, `count-digest-shard.ts` reads that named artifact using
`readDigestSelection` and the planner's authoritative `dispatch_count`. It
validates the UTC day, unique derived IDs, ordered ranks, nonblank text and every
assignment's matrix range, then counts only the requested shard. Missing or
malformed selection fails; an empty trailing matrix slot counts zero and skips
model startup. It does not truncate text, infer the matrix from assigned IDs,
read today's partition config, or invoke Python Work.

## Design rationale

Keeping assignment separate from selection allows real concurrent downstream
work without changing which articles were chosen. One in-memory result
prevents metadata and summarizer text from drifting into different choices.

The worker count follows the selected count because every extra worker pays the
model-weights restore again, the largest fixed cost in the pipeline, and a
fixed count paid it for every worker a small day did not need
([run limits](../../concepts/config/run-limits.md#rejected-alternatives)).
The planner owns the count and the assignments so a consumer reads one answer
instead of deriving its own share.

## See also

- [Curation](feed-curation.md)
- [Operator APIs](feed-operator-api.md)
- [Ledger reference](../../reference/feed-planner-ledgers.md)
- [Persistence](../contracts/persistence.md)
