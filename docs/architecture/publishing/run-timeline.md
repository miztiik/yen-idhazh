# The run timeline

**Last Updated**: 2026-12-02

What shape does the newest run's clock have, and where do its facts come from?

The Pipelines `runTimelineQuery` reads native item-health cells at view time.
The native contract is
[`item_health.py`](../../../backend/idhazh/contracts/item_health.py).
The browser derives the clock in
[`console/pipelines/run-timeline.ts`](../../../frontend/src/lib/console/pipelines/run-timeline.ts).
There is no public monthly timeline, producer, retention knob or second row
contract. No source ledger was deleted.

## Two measurements, not two grains

The default **Elapsed time** view draws one recorded window per shard. Among
articles with valid UTC start and finish pairs, it spans the earliest start
to the latest finish. The run-wide axis uses the same bounds across the run.
A left gap means a later recorded start, and a right gap an earlier final
completion. The interval can include parked waits and does not measure
continuous activity. Workflow setup and publication are outside this window.

**Item work** instead adds recorded, nonnegative `item_total_ms` readings per
shard, starting every bar at zero. Those costs exclude parked queue waits; they
are not continuous intervals beginning at fetch start. Its independent domain
is the largest shard cost. Neither view stacks call totals or estimated visual
time onto a wall clock.

Both views sort descending by the measurement shown, with shard number breaking
ties and unavailable readings last. Longer is not automatically less efficient:
the items and failures can differ.
Duration labels retain seconds beyond an hour and carry rounded seconds into
the next minute rather than printing a sixty-second remainder.

## Coverage and inspection

`newestRunRows` compares numeric run suffixes with BigInt, not lexical ordering.
Every distinct recorded `machine_shard` in that run becomes a row in both
views. The displayed shard count is the size of that set, with no row cap or
assumption that IDs are contiguous. It is not the current configuration's
dispatch count. A worker with no recorded item identity cannot be reconstructed
or timed from these rows; no placeholder or zero reading fills that absence.
The panel puts the run and its recorded shard count above the plot and says
that workers without linked article records are not listed.
The selected run comes from the newest day available to the live-aware
item-health query, which can differ from the newest published day elsewhere.

Run totals include every recorded item, even one whose shard is missing.
Endpoint coverage and cost coverage are independent: a missing end never
removes a measured cost, and a missing cost never removes a valid interval.
Missing or reversed endpoints do not produce inferred ends. The readout names
coverage per run and shard; unmatched shards are counted explicitly.

Processed items per minute counts all attempts, including failures, over the
recorded item window, only when every item has a valid endpoint pair and that
window is positive. It is not a publication rate or a concurrency estimate.

Selecting a shard opens article details. Items default to descending cost;
start-time ordering preserves sequencing inspection. `console.timeline_bars`
bounds each page of article details, never the shard rows or run arithmetic.
Pagination retains access to every article in that shard.

The collapsed row shows the article ID and three separate readings. **Work**
is recorded `item_total_ms`, excluding parked wait. **Parked wait** is
`queue_wait_ms`: the pre-model wait the digest worker records, after removing
the article's own fetch, extraction and analysis time. It is not model-server
wait. **Recorded elapsed** is the recorded UTC finish minus the recorded
UTC start, and requires a valid pair with finish at or after start. Neither
endpoint is inferred from work or wait. Zero remains measured; an absent or
invalid duration reads **Not measured**.

Stage averages reuse the complete, reconciling cohort from
[`duration-cohort.ts`](../../../frontend/src/lib/console/duration-cohort.ts):
fetch, extract, analyze, summarize and checking, with positive unclaimed time and
overlap kept separate. They reconcile to Work only. A row written before the
analysis stage existed has no clock for it and reads as zero there. The cohort
and excluded clocks are named; incomplete items still contribute their
recorded costs to item work. An expanded article adds the known stages, robots
reading, status, UTC endpoints and signed gap. Label, summary and visual-plan
readings are non-additive details; the estimate flag distinguishes apportioned
visual-plan time from a separately measured clock.

## Design rationale

The worker fetches before processing its ready list, so an article's work can
be separated by a parked wait. Adding queue-excluded cost to the original
start shortens the apparent run; summing stages per shard cannot restore those
missing intervals. Recorded endpoints and work totals therefore need separate
axes, not normalized fills or an inferred active start.

One row per shard keeps the main comparison compact as article counts grow.
The default no longer shows simultaneous all-article sequencing; article
identity, ordering and recorded readings remain in the inspector. Exact
busy/idle stretches require active-interval recording and cannot be recovered
from these totals.

## See also

- [what-the-pipelines-route-draws.md](what-the-pipelines-route-draws.md) - native panel queries and drawings.
- [telemetry-series.md](telemetry-series.md) - projection retirement and retained state.
- [../../concepts/console-design.md](../../concepts/console-design.md) - shared drawing and readout rules.
