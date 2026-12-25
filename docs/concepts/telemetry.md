# Telemetry

**Last Updated**: 2026-11-19

How the pipeline records progress, timings and outcomes. Logs explain a running process; committed, validated rows supply later runs and operator views.

Storage and publication follow [telemetry intent](telemetry-intent.md). Read
[the ledger registry](../architecture/contracts/ledger-registry.md) for current
paths and consent. New charts fetch and query their data in the browser;
remaining projections and prerendered data routes are known migration work,
not patterns to extend. The validated `publish_to_data_explorer` entry controls
which compact ledgers the Data explorer offers and which compact indexes and
indexed files the site build copies for its ordinary panels. The explorer can
also read those files directly from the configured repository; it does not
depend on a site rebuild. Each copied file includes every column, and the
repository that commits it is public, so none of its columns is private
([what the site holds for the door](../architecture/publishing/how-the-query-door-answers-a-panel.md#what-the-site-holds-for-the-door)).

## Operation metadata is not a trace recorder

The shared TypeScript library defines event occurrence, execution and operation
metadata. The [identity contract](../architecture/contracts/identity.md#4-native-typescript-event-and-operation-metadata)
owns its fields, creation and W3C propagation rules. Service formats remain
owned by their current contracts.

The neutral Python API host supplies the bound native metadata copy and W3C
codec. Scorer event readers preserve supplied carriers and true untraced
absence under the [native identity rules](../architecture/contracts/identity.md#6-hhem-execution-and-event-identity).
Reader support alone does not enable scorer HTTP or worker propagation.

The OpenTelemetry API and core codec packages supply metadata only. They install
no provider, tracing SDK, instrumentation, recorder, exporter or collector.
They add no timing tree, trace file, output directory, telemetry switch or
shutdown flush. Backend pipeline envelopes, the local span writer and the SDK
prohibition below remain unchanged.

## The envelope

Nested events use `{ ts, src, v, run, name, level, ctx, data }`.

| Field | Meaning |
| --- | --- |
| `ts` | Event instant in UTC |
| `src` | Emitting stage or subsystem |
| `v` | Envelope version |
| `run` | Run identity |
| `name` | Declared event name |
| `level` | Severity |
| `ctx` | Stable item, source and model context |
| `data` | Event-specific values |

The typed helper in [telemetry/events.py](../../backend/idhazh/telemetry/events.py) builds the envelope. `ctx` and `data` vary by event. A log envelope is not a persisted payload contract; a row a later process reads is.

## Event names

The retained Python recorder declares these names in `EventName`.
Native Work writes the flat records to stderr. `logging.item_lines` controls
start and sealed item records and the shard summary; `logging.stage_lines`
controls stage and call completions. Heartbeats stop when the request settles
or is cancelled. A cancelled shard has no `shard.done` record. A resumed shard
uses verified retained health rows for the final summary without logging those
items or counting their model calls again.

### The two nested events

- `item.summarize.failed`: the model request did not produce a summary. Record the typed failure and exception type.
- `item.visual.failed`: an attempted picture did not land. The item may publish without it; distinguish that failure from a deliberate no-picture result.

### The six flat records

- `item.start`: the item entering work.
- `stage.done`: a named stage completed, including call identity and prompt/reply counts where applicable.
- `model.waiting`: an active request's elapsed wait. `logging.waiting_heartbeat_seconds` controls the interval; zero disables it.
- `item.done`: a settled success or failure.
- `item.abandoned`: an item the shard ended without attempting.
- `shard.done`: totals, failures by code and the slowest item.

Flat records carry envelope fields and cells at one level. Their item cells use
`ItemHealthRow` names. Native Work logs request hashes, lengths and whether capture
was written, not source or model text, titles, failure prose or source URLs.
Do not invent log-only spellings for an existing measurement.

## The span tree

`observability.tracing_enabled` controls tracing. A span records a start instant, duration and parent, so a reader can inspect a slow sub-step rather than only a stage total. Disabling tracing writes no traces and must not change pipeline results.

The retained Python tree includes item, fetch, robots, extract, tag, summarize,
render-prompt, model-call, parse-reply, score and visual-planner work.
[telemetry/spans.py](../../backend/idhazh/telemetry/spans.py) owns that vocabulary.

A model-call span is a generation with model identity and token counts. Prefill and decode are reported durations on it, not child spans: the server reports those totals after the request, without independently measured start instants.

### Text never leaves the process

This rule applies to telemetry capture, not to the article's authorized model request.

- Record only declared attribute keys and validated values: digests, counts, flags and closed names.
- Do not put article text, prompts, replies, URLs, titles, request headers or secrets in span attributes.
- Record full UTF-8 SHA-256 digests and lengths when the question is whether two inputs were identical.
- Reject invalid attributes rather than silently dropping them.
- Exercise the leak checks with real injection fixtures. A shape check alone cannot detect article text that happens to match an allowed token shape.

### Where a span goes

Native Work records local spans only when tracing is enabled and the registered
trace family is active. Delivery verifies the closed file before committing
it under `state/traces/`. There is no hosted collector, telemetry SDK,
destination environment variable or second export path. Tracing does not
control whether an item settles.

## The committed traces, briefly

Raw traces retain nesting for recent-run inspection. Their layout is `state/traces/<YYYY>/<MM>/<DD>/<run>-<attempt>-<job>-<shard>.jsonl`; each line is one span. The `traces` gardener task removes expired files according to `config/gardener/traces.json`.

Delete expired traces rather than summarising them again. Item health keeps the stage measurements the console needs. No publication gate or reader page may depend on a raw trace being present. A gap before tracing was enabled is missing instrumentation, not zero work.

`idhazh telemetry item <item_id> --date YYYY-MM-DD` prints the item's settled
health rows and each matching trace tree. The date is required and means UTC.
Health uses the shared ledger reader, including packed days, months and years.
The command reads trace files from that day alone and applies the current
retention `window` in `config/gardener/traces.json`, the only Gardener setting
it reads, even when expired files remain.
Missing or expired traces leave health visible with a reason.
The diagnostic matches the retained Python per-item trace ID or the validated
item ID in native Work's W3C analysis and scoring spans. It also checks the
native span's run and shard against the writer file. Untagged shard work and
older native spans remain unattributed.

Trace groups name the run, attempt, job and shard in deterministic order.
Older filenames that did not record an attempt or job label those as unknown.
Settled health is not attributed to an attempt. Parent links preserve nesting;
two item passes remain separate lines and their elapsed times are never added.

## The item-level census

Item health records every planned item, including failures and items not attempted. Keep the denominator beside the outcomes.

The worker seals a validated row while it can still observe host samples, request waits and model timings. Worker publication and assemble prefer that same row. Reconstruct from article and summary payloads only when the sealed row is missing, and leave unobservable cells absent.

See [item-health clocks](../architecture/sources/item-health.md#the-structure) for
the meaning of request time, model wait and stage gap.

Workers file settled items. Assemble accounts for missing work after it knows what arrived. Shared ledger identity and settlement rules prevent the two writers or a retry from counting one item twice. [Item health](../architecture/sources/item-health.md) owns column meanings and failure codes.

## Visual-design attempts

The work stage records each settled visual decision before writing the summary
or starting scoring. Items that never reached visual planning write no attempt.
Model none, no-table refusal, output-budget and window cuts, validation,
shape/config/compiler refusals, chart delivery and render failure all use
the same mapping in `services/digest-worker/src/record-digest-visual-attempt.ts`
and the standard ledger writer.
Completed immutable writes remain available to the publisher if later work fails.

Historical retired visual types keep their recorded family, outcome and
identity. They do not enable a producer or reader, and are not rewritten as
model declines.

`VisualAttemptRow` copies the exact decision `visual_id`, requested and delivered
types, first validator rejection, delivered marks and nullable floor evidence.
Its `downgrade_depth` means the deepest searched rung, not the selected
replacement's depth. Extraction count and class use the same article measurement
as item health. Missing measurements stay null.

A drafted plan remains `decision=visual` when refused: `none_reason` names the
gate and `state=absent` records no delivery. Five implemented reason members
name gates, not call sites. Several shape/config/compiler refusals intentionally
share `validation_failed`. `rendered` means a data file was written; it does not
prove publication or a human decision to keep the visual.

The [ledger registry](../architecture/contracts/ledger-registry.md#visual-design-attempts)
owns identities and staging. The
[retention reference](config/retention-ages.md#every-tree-names-its-own-cleanup-age)
owns expiry. No aggregate ledger, permanent summary, retry feature or new
publication rule is part of this record.

Use the [visual-attempt report](../how-to/report-visual-attempts.md) to group
these existing measurements for named UTC dates in an on-demand Parquet file.
It adds no quality judgment and changes no setting.

The visual measurement scope is closed. Additional human review modes,
weight/prior fitting, automatic worked-example selection, comprehension
studies and reviewer phases are abandoned. The delivered local review
artifact and Parquet report remain available and unchanged.

## What the machine was doing

Sample changing host conditions around the item they describe. Do not substitute a shard average for an item's CPU or memory reading. A missing operating-system reading stays absent and must not fail the item.

Read fixed host facts once per job. The host-fingerprint row records machine capabilities, probe results and job-level counters; the item row records conditions during its own work. Join them through their declared identities rather than repeating fixed host facts on every item.

[Host metrics](../reference/host-metrics.md) defines the columns. [Pipeline cost](../reference/pipeline-cost.md) defines valid rate and memory comparisons.

## No network sink

- Backend logging goes to stderr through standard-library logging, configured once at the entry point. Plain command logs format timestamps in UTC with a trailing `Z`. GitHub Actions retains that stream as the job log.
- Frontend logging goes to the browser console. Do not add a beacon, collector request or runtime analytics SDK.
- Never log credentials, signed URLs or request headers.
- Tests may replay captured structured events without a network connection.

## Logs are not the record

Logs and raw traces help explain an execution. They expire. Facts required by later runs or operator charts belong in validated committed payloads, not in a log scraper. Pipeline correctness must be independent of tracing.

## One writer, one grain, one ladder

A record's grain is what one row describes: an item, an observation, a feed, an address, a shard or a day. Keep separate records when their identities or retention needs differ. A feed that returned no items cannot be represented by an item row; a publication-membership record must not disappear when detailed item measurements expire.

Reuse the [persistence API](../architecture/contracts/persistence.md), not a second writer or path formula. Use the registry for paths and configured lifecycle rules for retention. Compact only when the result preserves the questions readers need to answer. Do not merge records merely because they sit under the same directory.

### Where a judging night files what it measured

File a measurement by what it describes, not by which workflow executed it. The council records whether work started, finished or timed out. Each judge records its own selections, verdicts and quality measurements. A judge's pair verdicts and threshold history belong to that judge, not to the council that scheduled it.

The [council contract](../architecture/publishing/llm-council.md) and ledger registry own the exact shapes and paths. Keep judge-specific fields out of the shared council outcome.

## Design rationale

Structured events share names with the data they describe, so logs and records cannot quietly drift into different vocabularies. Spans add timing structure that flat rows cannot express. Item health keeps stage measurements; short-lived traces keep recent detail. One persistence path controls storage without forcing unrelated populations into one row shape.

The Pipelines page does not print robots, tag, prompt-render or reply-parse
totals. Those timings sit inside stages already shown and lose the item and
attempt when added across a shard. The eight item-stage fields and the main
timeline remain. An operator inspects a particular item's parent-linked trace
instead; expired detail is reported as unavailable, never reconstructed from
settled health or treated as zero. No extra committed aggregate or public
payload is needed for that question.

## See also

- [telemetry-intent.md](telemetry-intent.md) - required storage and browser design.
- [../architecture/sources/item-health.md](../architecture/sources/item-health.md) - item outcomes and columns.
- [../architecture/contracts/persistence.md](../architecture/contracts/persistence.md) - writing and reading records.
- [../architecture/contracts/ledger-registry.md](../architecture/contracts/ledger-registry.md) - current paths and identities.
- [../reference/host-metrics.md](../reference/host-metrics.md) - host readings.
- [../how-to/run-the-gates.md](../how-to/run-the-gates.md) - checks.
