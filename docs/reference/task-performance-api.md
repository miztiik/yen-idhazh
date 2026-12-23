# Task Performance API

**Last Updated**: 2026-12-22

How does a pipeline task record its elapsed time and resource use?

`services/task-performance` owns the command. The existing loopback machine
listener mounts it beside Host Probes and Host Fingerprints; there is no
separate listener. All callers write to the same
[`task-performance` ledger](../architecture/contracts/ledger-registry.md#task-performance).

## Time a task

TypeScript callers that time one task in their own process can use
`runMachineTelemetry` from `@idhazh/host-probes/machine-telemetry`. It
supervises `machine:8788`, pins the runner process for the opening Host
Fingerprint capture, verifies the written fingerprint Parquet before linking
its `unit_id`, starts `startTaskTimer` immediately around the guarded task,
and files terminal `success`, `error`, or `cancelled` task performance while
returning the completed telemetry receipts even when the task fails. A caller
that passes `profile` also has its process profiled while the task runs, on
Linux, so the reading carries the machine's CPU and memory and the process's
own; `machine-only` leaves the process's own cells null, for a task whose work
runs in child processes. A profile that cannot be taken leaves those cells
null, is reported as `profileStatus: "failed"` and never changes the task's
outcome. The
Gardener's plan route is such a caller: it times its planning and
[keeps the receipts as a bundle](gardener-api.md#measure-the-plan). A runner that
opens under its job's name and times one operation of that job passes
`opening_task_name`, so the opening fingerprint is filed under the job and the
reading under the operation; without it both carry the guarded task's name. A
reading that cannot be recorded rejects the call and returns no receipts, so a
caller that keeps the opening in that case passes `onOpeningRecorded`, which is
told once of the opening's file as soon as it is written and verified, before the
task runs. The Gardener's routes do, so their bundle then holds that opening alone.
A runner that opened in an earlier call passes `linked_opening`, naming that
opening's unit or null: the call captures no fingerprint and returns the status
`linked`, and its reading links to that unit, whose file the caller has first put
in `stateRoot`, where the recorder verifies it. It is for a job that times two
operations on one runner, so that one opening serves both readings.

A caller that times several tasks of one process uses `withMachineSession` from
`@idhazh/host-probes/machine-session`, the steps `runMachineTelemetry` is built
from: one listener, `captureOpening` once and `timeTask` for each task, each
reading linked to the opening or to none. The
[Gardener's shard route](gardener-api.md#measure-a-shard) is such a caller.

TypeScript callers that manage timing directly use `startTaskTimer` from
`@idhazh/task-performance/timer` before the work and stop it once upon success,
failure, or cancellation.
Elapsed time uses a monotonic clock; the start and end are UTC. No process
sampling is required. If a caller needs CPU or RAM, start and stop a
[Host Probes profile](host-probe-api.md) for the actual process doing the work
and send only the summarized resource readings, not samples, PIDs or handles.

The Digest job and API task are both named `plan-feed-ingestion`. The workflow
times the planner's HTTP request, profiles the verified planner child, and
files the result under pipeline `digest`. The standalone planner uses the same API task
name under pipeline `feed-ingest-plan`. Saving planning time does not require
an available CPU counter, RAM measurement, or fingerprint. The Digest
planner also records `persist-data` for its existing metadata POST. The
client uses the matched receiving trace and elapsed time of the bounded
terminal reply, or observes an interruption after submission. It does not
retry the POST or use the finalizer's lifespan as the measurement. The
receipt has null UTC endpoints and no host link in its separate private
recorder. After the metadata batch is confirmed, the caller may append just
that verified raw file on the confirmed commit. A changed base leaves the
receipt private and does not change the metadata result.

The Digest
`run-model-guardrails-canaries` job files one task of its own name under pipeline
`digest`; it times only the step that records its results, not the planner or the
worker that ran before it.

The Digest Publisher times retained intake as `restore-digest-inputs`, the
first candidate as `assemble`, and delivery as `publish-digest-day`. These
windows do not overlap; rebuilding against a new Git base is delivery work,
not another assembly window. Each row belongs to the executing job and its
opening UTC day, not the source run being recovered.

Grouping, cluster recording, Top stories selection and search encoding use
separate service totals. Cluster and search timings end at a bounded reply
from the owned listener, before candidate policy or vector packing. Every
call, including each search batch, sends its own W3C context. Publisher
accepts a reply only as timing evidence when its receiving context matches;
the existing lease and response checks still decide whether to trust the
result. Top stories timing comes from the owned selector's terminal event
for the grouping request that called it. Missing or mismatched evidence
logs a safe diagnostic and contributes no invented duration. Repeated
calls contribute only observed durations, without UTC endpoints. Do not
add service totals to workflow intervals or to each other: a parent
request includes its nested calls.

The Publisher retains the verified opening fingerprint and original task files
with their receipts. Check-only keeps that evidence private. A publication
may append only those raw files after terminal observations close; recording
or telemetry delivery failure does not retry or change the content result.
Scheduled publication records `prepare-digest-corpus` only around the admitted
corpus call, not artifact downloads, readiness or retries. Its private result
is retained before publication and its telemetry can be appended afterward.
The `review-digest-day` row times the bounded review write after publication.
Both retain observed failures and do not claim a host link from another
listener. A refusal before a task starts is a diagnostic, not a timing row.
Terminal recording shares one machine command timeout across its rows. A
telemetry append is cancelled at the Publisher command deadline; it does not
receive a second Git retry window.

Council launches its recording listener through the shared command
supervisor. Its draw and settlement listeners admit the opening UTC day and
the selected work days; the commands record each tenant and day themselves.
The native model owner records serving counters separately.

The [llama serving task](api-routing.md#current-llama-serving-family) logs
startup and readiness separately from the caller's work. It captures final
serving counters only from its verified child before shutdown. The caller
decides whether to file a Task Performance receipt. Startup and decoder proof
time is not a measurement of weight loading, so it does not fill `model_load_ms`.

Digest `work` and both Council judge callers file a `ready-work` interval.
The window opens after input admission and model or worker readiness, and
closes after local results or failure handling, before the receipt, serving
scrape, teardown or upload. Digest counts finalized attempted items, including
degraded items but not abandoned ones. Council counts verdict rows in the
verified export, not calibration calls. A verified empty result is zero;
an unverified count stays null. An observed deadline or cancellation files
`cancelled`; an ordinary failure files `error`. A pre-work refusal or an
unobserved process kill does not invent a row.

Digest Work counts validated, identity-matched completion envelopes, even if
their content is refused or the item is not sealed. Requests without a verified
reply and retained items that did not run again add no calls. Input tokens,
output tokens and server prefill-plus-decode seconds are each unknown if any
counted reply lacks the corresponding reading. The model totals exclude
label preparation, source analysis, scoring and serving.

The caller uses either the verified profile's endpoints, elapsed time and
resources together or the business window's monotonic timing with that
profile's CPU and RAM unknown. The Digest label command runs before the work
window. Historical label-process readings came from a launcher that retained
the child for a final process sample. The native launcher reaps the child on
exit and does not supply that closing sample. A disabled probe, lost worker,
or failed profile does not prevent
recording through a reachable listener. The host link remains the original
verified opening fingerprint or null. Recording never retries work or
changes its exit status.

Ready-work rows may include `task_cgroup` from the matched explicit close.
It preserves [private workload accounting](host-probe-api.md#private-workload-accounting)
as a separate field, including a bounded reason when it was unavailable.
Never attach group readings to fallback timing or include the private
group's identity, paths, PIDs or control files in the recording.

The [text encoder](../architecture/text-encoder.md#logs-and-task-performance)
files workflow task `encode-texts` once after draining the verified child.
It supplies counted input tokens and forward attempts from its native events,
not from the result vector width. Its trusted recording context selects one
accounting day. Standalone encoding without that context writes nothing.

## Record

`POST /api/2026-12-10/record-task-performance` files one completed
[task row](../architecture/contracts/schemas.md#task-performance) without
sampling again. The same listener accepts a trusted launch file with
`--serve --recording-context launch.json`, or a private `task_performance`
startup control. The launch owns the state root, registry and execution:
`run_id`, `attempt`, `pipeline_name`, `shard`, `git_sha`, and distinct UTC
`accounting_days`. Without a trusted execution the command refuses writes.

The body contains `date`, `writer` (the execution identity without
`accounting_days`, plus `task_name`) and `measurement`. A workflow task
requires `task_kind`, terminal `outcome` and `elapsed_ms`. Supply
`machine_memory_total_kib` only with the minimum available RAM from the same
[Host Probes sample](host-metrics.md#whole-task-typescript-samples). Unknown
measurements are null, not zero. Memory off refuses group and process RAM
readings, not elapsed time or CPU. New ready-work
rows use `process_measurements` and `process_inventory_coverage` instead of
flat worker readings. Neither the inventory nor a reader may sum RSS to
produce a task total. A supplied `host_unit_id` must match a verified
fingerprint for the same execution. The caller cannot set the destination or
output identity.

`written` returns the validated `row` and its one completed `files` receipt.
The existing work-unit producer key `host-probes` and saved row versions are
preserved. An equal retry returns the original receipt and row stamp even
after a restart. The response uses current field names, with nulls where an
older row lacks a measurement. Supplying a newly observed value for the same
task and attempt is different evidence and returns 409. A paused or retired
ledger returns `skipped` with no row or files. Bad input returns 400,
a foreign execution returns 403, and persistence failure returns 500.
The command refuses browser origins and bounds the JSON body.

The receipt is not publication permission. Callers verify the finished file
and deliver it through their [ordinary publisher](../architecture/publishing/committing.md#evidence-is-not-permission).

## See also

- [Host Probes API](host-probe-api.md) - profile and close the actual task.
- [Task Performance contract](../architecture/contracts/schemas.md#task-performance) - read and verify stored layouts.
