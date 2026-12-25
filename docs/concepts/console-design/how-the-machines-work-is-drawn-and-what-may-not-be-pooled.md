# How the machine's work is drawn, and what may not be pooled

**Last Updated**: 2026-12-23

A run can get different processors on its different shards. Show jobs, tasks
and serving measurements at the grain that recorded them. A run can have a
token total, but it does not have one processor. The
[Hardware publication contract](../../architecture/publishing/console-machine.md)
owns the calculations and source ledgers.

## Runners use one capacity colour per cache size

- Use one rounded stack per UTC day and the same L3 colours in the run stacks
  beneath it. Order each stack by the recorded counts, largest at the bottom.
  Paint groups by exact bytes, even though their labels use MiB. Missing L3
  stays neutral; measured zero is not missing.
- The key sits directly under the daily chart and counts the chosen day's
  jobs. Run columns are named `Run N`. Selecting a run does not shift the
  daily chart, and no job list is drawn under either plot.
- Separate prefill and decode on their own scales, prefill first. Use separate
  workload/model traces and name them in the key. Colour can identify a
  processor and cache pair in the overlay, but only labels establish the
  model and workload. Use solid Digest and dotted Council lines; neither
  placement frequency nor serving extremes stand for CPU efficiency.

## Resource use separates time, cores and memory

- Task CPU and elapsed shard time answer different questions. Show each sum
  and unit separately. In Processor use, fewer average cores reads as better,
  and a dotted line marks the configured processor limit.
- Time per article shows the middle shard of each run or UTC day, not one
  point per shard: hundreds of shard points are unreadable. The band spans
  the 10th to 90th percentile shard. Never pool article and verdict times.
- Shard memory comes last and plots RAM left, not RAM used: used RAM filled
  almost every column. The line is the least any measured shard had left, and
  the shading reaches the shard with the most. The axis is logarithmic, so
  gigabytes left on a tight run and on a roomy one both stay readable. Two
  dashed lines mark the runner's capacity and the room guide; the guide is
  neutral ink so it cannot read as an orange settings-change line. The list
  names the tightest shards, with a bar for each one's share left, and lets the
  operator choose which sampled process peaks to inspect. The key sits under
  them.
- An individual process's resident peak may overlap another sample in memory
  or occur at a different time. Do not stack or sum process peaks. No memory
  row or no process sample is an explicit absence, not a zero.

## Model panels move together without moving the plot

- Share one selected run or UTC day between prompt use and prompt extremes,
  and a second selection between cache and the two token plots. The compact
  caret control steps only through recorded positions. An explicit pin holds
  the headlines, even while another column has a hover tooltip.
- Prompt slots of different capacities stay separate. The candle has
  min-to-max whiskers, a shaded P90-to-P99 body, a P95 line and a separate
  capacity mark. Never shade the gap from the longest prompt to capacity.
  Report exact peak use and room from the same tightest slot.
- Cache boxes show the spread of the individual shares. A separate pool meter
  shows the total share. Read and Written have their own scales and tooltips.
  A deviation triangle points away from the earlier mean. A warning is a
  reason to inspect the cohort, not a verdict on the model or hardware.

## A run's elapsed windows and item work answer different questions

The [native run timeline](../../architecture/publishing/run-timeline.md)
uses one shard row per view, longest first. Its default elapsed view preserves
recorded starts and ends; its work view starts every cumulative cost at zero.
Neither longer work nor a later finish is labelled inefficiency.

Blank space before and after an elapsed window means a later recorded start or
an earlier final completion. Do not draw the full axis as a hollow progress
track: it invites the false reading that every shard should fill it. Internal
busy/idle stretches are not recorded by this instrument.

Keep whole-run duration and cost coverage beside their headlines. A missing
measurement is not zero, and an item missing an endpoint can still have a
recorded cost. Never label work divided by elapsed time as simultaneous items
or busy shards. Article inspections keep the exact readings and reconcile
stage averages over the same complete cohort.

## See also

- [Console chart rules](the-rules-every-console-chart-obeys.md).
- [Interpreting machine memory](../../reference/pipeline-cost.md#how-much-of-the-runners-memory-a-run-needs).
