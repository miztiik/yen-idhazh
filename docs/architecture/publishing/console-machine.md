# What the Hardware route draws

**Last Updated**: 2026-12-28

Hardware answers which runners handled the work, what it cost, and what the
model read and wrote. Runners, CPU/RAM Use and Model performance have static
entries under `/console/machine/`; the base entry opens Runners. Old `?tab=`
bookmarks open the corresponding path.

## The publication boundary

Each entry ships the shared shell, its panel titles and reserved axes, not
ledger rows. The selected preset is one UTC calendar across all three tabs.
Only the mounted tab asks the browser query door for data. Compatible questions
share an explicit-column scan. No chart reads run manifests, workflow plans, or
private captures. Date and retry handling follow the
[packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff).

The source disclosure reports actual coverage, which can end before the
requested window. A quiet span, an unpublished ledger and an unread answer
keep distinct states. A failed same-window refresh warns beside the last verified reading and
keeps its source dates. A successful retry clears the warning. No older
request can replace the active tab or window.

## What may not be pooled

### Runners

`host-fingerprint` is the recorded job receipt, not a unique physical machine.
Daily stacks group by exact reported L3 capacity, including a neutral category
when no capacity was recorded. The widest configured read keeps the colour and
name universe independent of the selected preset. The run view retains the
daily timeline and opens one stack per run on the selected UTC day, labelled
`Run 1`, `Run 2` and so on in run ID order. Retries and unnumbered jobs count;
a job with no run ID counts only on the day. Both stacks read only the host
records.

Serving rates come from paired token and second counters in `task-performance`.
The serving-rate and process-core reads follow the selected UTC window. An
older gap in serving evidence is reported when a wider selection includes it;
missing evidence is not a quiet day.
The join requires a matching host unit, run and attempt; Council's service must
also name the same tenant as the recorded judge task.
The throughput chart draws Digest and both Council judges. Each processor with
its exact L3 capacity is one pill. A processor is ranked by its median Digest
decode rate over the window, or by its most recently measured judge when it
served no Digest. Prefill ranks when decode ranks fewer than two processors.
The configured number of processors from the slow and fast ends start turned
on; a reader turns any on or off, but not the last. The ranking is not a
processor score. Each processor, kind of work and model is its own trace, and
line style tells the kind of work.
Prefill and decode sit side by side, stacked on a phone, each headed by the
shown processor ranked fastest. `L3 tier lanes` gives each processor its own
plot on one Y axis per phase. `Combined raw` puts every trace on one plot per
phase, coloured by processor. Lines are daily medians of shard runs. Lanes
shade each day's 10th to 90th percentile, and hover text gives the hovered
phase's range in both views.
Each lane heading gives the selected day's rate and model server cores;
`Combined raw` gives the cores under the headline, and hover text gives them
for every line. Divide the measured model-server process CPU milliseconds by
elapsed milliseconds in the same ready-work row, matched to the dated host,
run, attempt, task and shard. Missing process CPU or elapsed evidence stays
unmeasured; whole-task CPU is not a fallback.

### CPU/RAM Use

Task CPU charges the verified task process group. Elapsed shard time adds work
intervals that can overlap. Neither is whole-run wall-clock time. Processor
use divides task CPU by elapsed time, against a dotted line at the configured
processor limit. Whole-runner busy cores use the paired machine CPU share and
the recorded allowed-processor count. A residual needs both measurements for
the same shard. Throttling and host steal, when recorded, appear only in the
key.

Time per article divides each successful ready-work shard's task CPU, elapsed
and model seconds by its completed units. A shard that called no model is left
out, because what it finished was not the work being timed. A pill picks Digest
articles or Council verdicts, so the two are never pooled. Each point is the
middle shard of one run or one UTC day, and the band on task CPU spans the 10th
to 90th percentile shard.

RAM uses the task API's lowest available KiB and the total from that same
sample. Each period's line is the least RAM any measured shard had left, and its
shading reaches the shard with the most, on a logarithmic axis. Dashed lines
mark the runner capacity from config and the room guide, which is not a
platform limit. The detail selects among up to the configured number of shards
with the least RAM left. Sampled resident peaks name their process and
inventory coverage. They can overlap and are never added.

`task_cgroup` and `process_measurements` remain in the existing
`task-performance` schema. The slice projects these named nested cells to JSON
text at the scalar browser boundary; older files without them still return null.

### Model performance

The native `item-health` rows supply summary input sizes and the context
limit, the context size divided by recorded parallel slots. The two input
panels share a run/day selection. Input is what the model is sent (system
prompt and article, plus visual instructions for a planning call) and response
is what it writes. **Largest model call vs context limit** draws the largest
call (input plus response), the largest summary input and the P90 summary
input against the dashed limit on a logarithmic token axis. The largest call is
the highest `llamacpp:n_tokens_max` among a run's or day's Digest
`serve-summarizer` rows in `task-performance`: the model server counts it over
every call, visual planning included, and a run or day without a reading is not
measured. The headline and bar use that value, and the bar stays empty for a
run or day under two limits.

**Summary input range vs context limit** keeps each limit's own summary inputs:
P90 use and room, min-to-max whiskers, P90-to-P99 body, P95 line and the limit.
Its headlines are the largest summary input and what it leaves for the
response, from the same tightest group; movement stays neutral when the limit
set or the tightest limit changes. The plot does not fill the gap above the
maximum. No run reuses a daily percentile.

Cache boxes show each call's cached share: lowest, middle half, median and
highest prompt, on an axis fitted to those shares. Both candle charts outline
each box and cap its whiskers, and draw solid only when a column is too narrow
for an outline. By run, both draw only the newest runs that keep each candle at
least `candle_min_slot_px` wide, or the page that holds the pinned run; By day
draws every day. The headline and the bar divide summed cached tokens by summed
prompt tokens. Summary and Visual planning are separate, and one key under both
gives each share and prompt count. Earlier call kinds appear only when
recorded. Cache, Read and Written share one inspected run or day. Read and
Written show only totals, using the same paired articles and independent
scales, with faint shading under each line. A pin holds the shared value while
hover can inspect another column.

A click, a tap or Enter on a chart pins that run or day. The same gesture again,
or the pin chip, releases it and the panel returns to its newest reading. A
pinned run is named by its day and its place among that day's runs, because the
recorded run ID is a long number.

Token warnings come from a separate fixed-span `item-health` query over
earlier matching runs, or earlier UTC days in the day view. That read covers
far more history than the charts, so the panels draw and offer Refresh without
waiting for it, and the warnings read as checking until it lands. A triangle
marks a total more than the configured number of sample standard deviations from
that history. Runs match on model, quantisation, context size, slots, threads, batch
size, temperature and summary budget. A recorded settings change, or a run or
day left unassessed, restarts the history. A different cohort, unknown settings
or incomplete history leaves a run or day unassessed. A day is compared only
with earlier days, never by inheriting a run warning, and today's total waits
until the UTC day ends. The query disclosure names the plotted token inputs
separately from the fixed-history assessment, and Refresh rereads both.

### Headlines, choices and notes

A headline's percentage is green when the measure moved the good way, using the
[direction configured for that measure](../../concepts/design-system.md#movement-colour-reads-the-measure-not-the-sign).
Choices are toggle pills, never a dropdown. A panel's method sits behind the
info button beside its title, so no paragraph or list runs under its chart. A
chart with no settings change in view draws no dated line and prints no
sentence about it; it still says when changes could not be marked. Hardware
draws a settings change as a grey dashed line, so the marks stay the only
strong colour.

### Layout

Each panel takes a full row, and no section heading repeats what the tab names.
A panel title names its unit, so axis ticks are plain numbers. Line plots are
taller than bar charts, so small differences stay readable; the time-per-article
lines fit their readings with a little air, while bars and processor use start at
zero. Row count and line heights are
[Hardware knobs](../../concepts/config/appearance.md).

## Design rationale

Use a single calendar so switching panels changes the question, not the time
under inspection. Read on tab activation so opening Hardware does not compete
for every ledger at once. Reserve the widest reads for the stable host
identity universe and the token baseline, which must not change with the
display preset. Keep a default selection distinct from a pin, and update the
readout without rebuilding plots when the pointer moves. The chart is its own day
and run picker, so no panel spends a row on step arrows.

## See also

- [Console frame](console.md) - shared shell and date control.
- [Hardware drawing rules](../../concepts/console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md).
- [Host measurements](../../reference/host-metrics.md) - current and historical instruments.
