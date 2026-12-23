# What the pipeline records about the machine it ran on

**Last Updated**: 2026-12-11

Every host-fingerprint field, what it means and which readings are optional.
The hardware fingerprint is reusable by any pipeline. Callers name their
pipeline, task and shard; no workflow enum or digest-specific identity is needed.
The TypeScript fingerprint service writes one hardware-only opening capture per
instrumented runner job. Host Probes collects transient CPU and memory profiles
and files closed work or model-serving observations in Task Performance. Item
resource readings and diagnostic memory files are separate optional instruments.

Read this when a number surprises you and you want to know which machine
produced it. Runner hardware varies between jobs, so compare measurements only
when their recorded hardware and conditions match.

**The operator console reads it, from 2026-09-17.** Which machines one run was
given, whether some machines do the same work slower, what kinds of machine we
keep being given over a window, and what a task's own clock and serving
throughput cost. Which panels draw it today is
[../architecture/publishing/console-machine.md](../architecture/publishing/console-machine.md),
because the panel list is a config file and a count repeated here would go stale
on a config edit. What each may draw and what it may never draw is
[../concepts/console-design.md](../concepts/console-design.md). The browser asks
for declared panel cells through `frontend/src/lib/console/queries/machine.ts`
over the published host ledger. These measurements appear on the
operator console, not on the news-reading pages.

## Where it lives

| | |
| --- | --- |
| Contract | [`backend/idhazh/contracts/host_fingerprint.py`](../../backend/idhazh/contracts/host_fingerprint.py) |
| Schema | `HostHardwareRow` for captures; `HostFingerprintRow` for supported retained hardware and model readings |
| Ledger | The caller's state root, then `raw/host-fingerprint/<YYYY>/<MM>/<DD>/`; compaction uses the matching `compact/host-fingerprint/` path |
| Files | one immutable `<file_id>.parquet` per completed write in the day directory. The reader settles the later whole row of the same work unit; neither file is edited. |
| Producer | [`host-fingerprints`](../../services/host-fingerprints/src/index.ts) API/CLI. Python callers request captures and retain verified original files rather than collecting or rewriting them. |
| Read by | `/console/machine/`, through the browser questions in `frontend/src/lib/console/queries/machine.ts` and shared helpers in `frontend/src/lib/console/machine/records.ts` |
| Key | `date`, `run_id`, `pipeline_name`, `task_name`, `shard`; legacy rows use `job` instead. The current `job` is the actual workflow job, not a substitute for a pipeline task. |
| Switches | `host_fingerprint` for host-row writes; `host_fingerprint_placement_enabled` for placement metadata; `memory_profiling_enabled` for memory/page-fault observations only |
| Committed | The caller owns publication of the files returned by the recorder |
| Shown on news-reading pages | **no.** Operator surface only |

**The collector is independent of its callers.** A pipeline may use the shared
recorder or leave host telemetry out. Existing historical readings and recovery
backups are not rewritten.

The Digest and manual feed planner jobs use the same local machine listener
for their opening fingerprint and [terminal task measurement](task-performance-api.md#time-a-task).
The Digest job captures under pipeline `digest`, job `plan-feed-ingestion`;
the manual job keeps pipeline `feed-ingest-plan`, job `isolated-plan`.
Task records use the API operation name, which is independent of the job.
The Digest planted-canary job `run-model-guardrails-canaries` files its own
fingerprint from its result-recording step, under pipeline `digest` and its own
job and task name.
A disabled fingerprint skips the host write without disabling timing.

Council captures before each runner's admission or phase work so a refusal or
later setup failure does not erase the opening evidence. The TypeScript caller
uses the same machine API, checks the exact Parquet named by its receipt, and
retains those original bytes at the collector's existing path. A later work
listener can link the retained opening but does not recapture it.

The [article illustrator](../how-to/compare-digest-illustrations.md#run-on-hosted-workers)
uses the same TypeScript API on the prepare, model, and report runners. It
uses the actual job name and a distinct task per model, then publishes the
completed original files from the report job.

The API writes its raw Parquet under the caller's run state root.
`host-fingerprint.json` retains the request identity, validated row, unavailable
reasons and completed file receipts. Capture, delivery, recovery and cleanup
verify the request and original Parquet against the workflow job, independently
of the receipt. The delivery child receives the expected job over its private
startup pipe, never in the HTTP request. A retained file with a null job is
readable for delivery only when its task matches that invocation. Host
persistence or validation failure remains failed evidence,
not a fabricated row. Missing hardware stays unavailable. The Markdown report
shows L3 and total machine RAM capacity in MiB; stored `l3_cache_bytes` and the
hardware hash do not change. The independent copy/cache proof remains in CI and
its temporary host files are removed rather than published as real-run
observations. See the
[commit policy](../architecture/publishing/committing.md#design-rationale)
for validation, retries and the four planner-only day indexes.

Whole-instrument off and memory-only off are different controls. Their exact
configuration, overrides and effects are in [Controls and precedence](#controls-and-precedence).

## Collection and limits

The fingerprint groups hardware characteristics; it is not a unique machine
serial number. Its pipeline/task/run/shard identity says which execution produced the row.
Per-item resource readings live on the item-health row, not in a second copy of
the job fingerprint.

The native writer uses fingerprint algorithm 2. Logical counts come from the online
CPU list, physical counts require complete package/core topology, and target
capacity uses a verified target process, not the listener. Missing or contradictory
inputs stay null. A missing frequency entry does not reduce the CPU count.
Item CPU shares are unknown when the aggregate line lacks its four required
counters, any counter resets, or the resulting shares are impossible.

The work stage receives the owned server's PID and kernel start ticks from
the serving task, without looking up a process by name or reading a PID
file. See
[Digest item windows](#digest-item-windows-and-shard-memory) for the item and
shard readings and how the collector handles an exited or reused PID.

Table A - collected measurements

| ID | Capability | Required status | Recorded result and limit |
| --- | --- | --- | --- |
| A1 | Hardware identity | Core | CPU model/vendor/family/stepping, microcode, watched flags, L3 and versioned fingerprint. A fingerprint groups reported characteristics; it is not a machine serial number. |
| A2 | CPU topology | Core | Visible logical processors and fully validated physical cores. Unknown or contradictory source data stays null. See [CPU capability fields](#what-the-processor-can-do). |
| A3 | CPU capacity and frequency | Optional | Affinity/cpuset, quota and frequency observations. Frequency reads are off by default. |
| A4 | Task timing and model counters | Optional, separate ledger | Task Performance keeps task duration, model load, and server prompt and generation counters where observed. |
| A5 | CPU and load over an item window | Optional | Whole-window busy/steal share, busy extrema and closing one-minute load. |
| A6 | Memory and page faults | Optional | Selected process RAM, machine RAM/swap, available-memory minimum and major page-fault delta. |
| A7 | Memory artifacts and copy speed | Optional | Process/sample files, server RSS and an opt-in copy benchmark. The copy probe allocates two buffers and competes for memory bandwidth. |
| A8 | Ledger writing | Optional | Immutable files through the native writer. A pipeline chooses whether and how to publish its writes. |

The live runtime is Linux with `/proc` and `/sys`, as on the Ubuntu runner.
Windows development or recorded-fixture success does not certify live Linux
collection. Unsupported or missing observations are unavailable, never zero.
Missing observations remain empty cells; collection does not invent a reading.
Memory diagnostics are separate from the persisted hardware fingerprint.

## Independent fingerprint API and CLI

`services/host-fingerprints` collects hardware, capacity, optional frequency,
uptime, placement and the runner label into `HostHardwareRow`. Neither HTTP
nor CLI accepts task timing or model counters in a hardware capture. The
retained-data reader preserves historical hardware and model measurements.
The service is build-time operator tooling, not a backend for the published site.

Fingerprint HTTP and CLI follow the
[native event standard](../architecture/contracts/identity.md#native-api-support).
The producing boundary emits `host_fingerprint_completed` with the actual
`written` or `disabled` status, or `host_fingerprint_failed` with
`code: "HOST_FINGERPRINT_FAILED"`. These events contain no hardware row,
measurements or output paths.
Health remains a native JSON read with no capture side effects; CLI result
stdout and persisted hardware rows keep their existing shapes.

`machine_memory_total_mib` is total RAM visible to the Linux kernel at capture,
from `MemTotal` in `/proc/meminfo`. Linux kB means 1024 bytes; division by 1024
gives MiB without rounding. This optional positive number is machine capacity,
not free or available RAM, process memory, a cgroup limit or a task sample.
Missing, malformed, duplicate, oversized or unsupported input leaves it null
with an unavailable reason. Task-memory profiling does not control this capacity
reading. Total RAM is not part of the hardware hash, and `l3_cache_bytes` stays
byte-valued.
Older rows without this field read it as null and retain their original version
stamp and measurements; historical files are not rewritten.

From the service directory, run:

```text
bun run src/index.ts --fingerprint --context caller.json --state-root generated-state
bun run src/index.ts --serve --state-root generated-state
```

`caller.json` is an operator-authored input, not fetched article data. Its shape:

```json
{
  "date": "2026-10-21",
  "writer": {
    "run_id": "2026-10-21-123",
    "attempt": 1,
    "job": "inspect",
    "pipeline_name": "fixture-pipeline",
    "task_name": "inspect-host",
    "shard": 0,
    "producer": "telemetry.silicon",
    "git_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

`job` identifies the actual workflow job, or is null when there is none.
`pipeline_name` and `task_name` identify the work independently. Producer
`telemetry.silicon` preserves the existing host work-unit identity; attempts
remain separate immutable writes and normal settlement chooses the later whole row.
For `idhazh fingerprint`, an explicit `--job` names the runner; without it the
native caller uses `GITHUB_JOB` if present.
Dates and timestamps are UTC. Integer inputs must be exactly representable
JavaScript safe integers; values outside that range fail rather than round.

`POST /api/2026-11-26/capture-host-fingerprint` takes `date`, `writer` and an
optional `target` with `pid` and Linux `start_ticks`. Unverified or absent
targets leave affinity and quota unavailable; quotas also require a shared
view of the target's cgroups and mount namespace. The CLI can measure itself
when no target is supplied; an explicit null asks for no target measurements.
Either caller can opt out of placement with `ask_placement: false`.
Task timing and model keys are refused even when null. They are not columns
in the raw hardware file. Success returns
`status: "written"`, the validated `row`, an `unavailable` reason map, and the
shared writer's `files`. Each file's `path` is relative to the caller's state
root, with POSIX separators; no absolute local path is returned. The caller
owns publication. The API writes raw Parquet only: it creates no index and does
not commit, push, compact or deploy. Validation failures return 400; oversized
request bodies return 413. A collection or persistence failure returns 500,
never a row or success-shaped paths. The CLI prints JSON only after persistence,
or exits nonzero and logs the failure on stderr.

`GET /api/2026-11-05/get-host-fingerprint-health` reports readiness and the selected instrument
switch without collection or writes. GET on the write endpoint returns 405.
Other methods are refused. Neither endpoint is cacheable. No endpoint accepts
an output path or metadata URL from the request.

`--settings <file>` selects the caller's `idhazh.json`; the committed file is
the default. `observability.host_fingerprint: false` returns `status: "disabled"`, `row: null`
and empty files, without host reads or directory creation. The shared
frequency and bandwidth fields remain authoritative. There is no competing
host telemetry setting in the service config.

`--config <file>` selects the authored service controls in
`config/host-fingerprints.json`. Defaults bind loopback on port 3004, limit
each host input and HTTP body to 1048576 bytes (1 MiB), permit at most 8192
online processors, read the eight named cache indices, and inspect at most
64 cgroup ancestor levels. These limits bound one collection; exceeding a host
input limit yields an unavailable reading, not a partial count.
The metadata URL is committed and restricted to the host link-local address;
its default deadline is 2000 milliseconds. Either the selected
`host_fingerprint_placement_enabled: false` or `metadata_url: null` prevents
metadata access and records `configured_off`. A deadline records
`metadata_timeout`; an unreachable transport records `metadata_unavailable`;
a status other than 200 records `metadata_http_<status>`; an invalid or empty
body records `metadata_invalid`; a body above the read limit records
`metadata_too_large`. These failures leave placement null, not the whole
fingerprint unavailable, and do not stop the ledger write.
`copy_repeats` defaults to three real memory transfers, taking their median.
Only tasks selected by the existing observability bandwidth list take that
optional benchmark; the recorded buffer size is derived from L3 and the shared
floor/cache multiple.

Linux reads named proc/sys files only. Online IDs determine logical count;
every online CPU must supply a package/core pair for physical count.
`/proc/self/status` supplies this Bun process's affinity, intersected with
online IDs. Cgroup v1/v2 quota uses the tightest visible ancestor; one missing
or malformed ancestor makes quota unknown. Frequency is optional; incomplete
maximum-frequency coverage is null, never a smaller CPU count. Algorithm 2
hashes only the existing seven static hardware facts using sorted ASCII JSON.
Windows and macOS return unavailable hardware, never invented measurements.

The named Bun checks cover authored Linux-format input transcripts, the
independently recorded full schema/types/nullability and hardware hash bytes,
real API-handler/CLI writes, and real Parquet WASM/Arrow readback. They run no
Python, read no backend source, install no Python package, and do not claim
that a Python reader ran. Backend code is not a TS test/runtime prerequisite.
The schema fixture records the shared row's columns, types, nullability and a
complete value. The named backend contract check
`backend/tests/contracts/test_host_fingerprint_snapshot.py` binds that
snapshot to the actual Pydantic model in CI. The Bun checks use the recorded
snapshot without a Python prerequisite; they do not claim that Python ran.
No test contacts an external service: loopback checks use the real HTTP listener,
placement replays bounded native response bodies
and transport failures; the CLI placement read is explicitly off. The live-Linux
test runs only on Linux and reports its machine separately; Windows fixture
results do not certify Linux collection or live cloud metadata access.

## Independent CPU and memory samples

The single-interval command is independent of task and digest observation.
From `services/host-probes`, run
`bun run src/index.ts --sample` for one JSON response, or
`bun run src/index.ts --serve` for `GET /api/2026-11-05/sample-host`.
The single-interval command does not create hardware identities or write state files.

`config/host-probes.json` owns the sampling interval, listener and read limit.
Its `source_text` block holds the bounds of the [source-text API](source-text-api.md)
that the same machine listener serves; sampling never reads it.
The defaults wait 1000 milliseconds between CPU snapshots, bind loopback
`127.0.0.1` on port 3005, and read at most 1048576 bytes (1 MiB) per proc file.
Missing or invalid controls fail startup by field name. No environment setting
changes these controls. Each request has its own opening and closing snapshot;
the wait is asynchronous, not a blocking sleep. `interval_ms` reports actual
monotonic elapsed time between those snapshots; `sampled_at` is the closing
observation's UTC instant.

The delay is requested, not a minimum-duration guarantee: timer precision and
scheduling can make the actual interval differ. `interval_ms` is measured from
the monotonic clock, never copied from configuration. Task work is not padded
to turn a partial observation into a full CPU window.

The response contains `cpu`, `memory_kb`, `vmstat`, and an `unavailable` map.
CPU percentages are differences from the aggregate `/proc/stat` line, not
lifetime averages. `user` includes nice time; `system` includes interrupt and
soft-interrupt time. `idle`, `iowait`, and `steal` remain separate. All five
percentages sum to 100 without intermediate rounding. Guest counters are
already included in user/nice and are not counted twice. A reset of any
contributing counter, no elapsed ticks, or invalid input makes CPU unavailable.

Memory `total`, `free`, and `available` come directly from the corresponding
`/proc/meminfo` fields. The `memory_kb` unit is Linux kB, meaning 1024 bytes.
The available estimate is never substituted with free memory. `vmstat` reports
the closing absolute counters `pgfault`, `pgmajfault`, `pswpin`, and `pswpout`
from `/proc/vmstat`: fault counts for the first two and page counts for the
last two. These are neither rates nor process-specific measurements.

Missing, denied, malformed, or oversized inputs produce null measurements and
explicit component/field reasons. Missing memory fields degrade independently.
Unsupported platforms return null observations with `unsupported_platform`,
without waiting for a CPU interval. Unexpected I/O errors fail explicitly:
the CLI exits nonzero and the HTTP server logs the error and returns 500.
Responses are not cacheable and are validated locally. They are transient
API data, not a persisted contract or a replacement for host-fingerprint rows.

`bun test` and `bun run check` in the service cover recorded Linux CPU inputs,
authored bounded memory/vmstat fixtures, real temporary-file interval changes,
the HTTP request handler and the CLI. No test contacts the network. Windows
fixture results do not certify live Linux collection.

## Whole-task TypeScript samples

A task wrapper measures actual work on a separate Bun worker thread, in
`services/host-probes/src/task-profile/task-profiler.ts`.
The thread takes an opening observation before
work, polls until work settles, then takes a closing observation and stops.
Synchronous JavaScript parsing cannot block its polling loop. Repeated closes
return the same result and report it once. Task failures and cancellation still
close the instrument. A cancelled caller does not detach unfinished work: the
wrapper closes when that work settles. Unexpected collector or report failures
are errors, not successful measurements.

`config/host-probes.json` owns three independent task controls:
`task_profile.enabled` starts the instrument, `memory_enabled` permits PID RAM,
and `machine_memory_enabled` permits whole-machine RAM and vmstat reads.
All three default to false. Their declaring schema states their retirement
conditions. Whole off starts no thread and reads no host or process file.
Machine RAM off performs no task meminfo/vmstat reads; CPU and separately
enabled PID RAM still work. PID RAM off does not disable machine RAM.
`cpu_window_ms` and `poll_interval_ms` both default to 1000 milliseconds.
Neither ends the task measurement: the worker observes the entire task.
The former sets the rolling CPU window; the latter requests one poll each
second. They remain independently configurable. Actual intervals can be
longer when collection or scheduling is slow; fast work can finish before
its first periodic poll and still has opening and closing observations.
`max_retained_samples` defaults to 128 observations and must hold the window's
polls plus two endpoints. Both raw CPU history and returned observations stay
bounded. Whole-task counts, extrema and endpoint differences survive eviction.
`lifecycle_timeout_ms` defaults to 10000 milliseconds for starting the collector
and for one closing deadline covering collector shutdown and asynchronous
reporting, not for limiting task duration. The owned collector stops before
the report callback runs. A callback that does not settle fails closing at
that deadline; it cannot keep the collector or HTTP shutdown waiting forever.
An actual-work failure and a reporting failure remain separate errors.

Digest profiles the Python `assemble` command on its own
runner. For Digest shard `work` and the two Council judges, profiling instead
brackets [admitted work through local output](task-performance-api.md#time-a-task),
not the enclosing command. The closed profile is recorded with its declared
accounting day, run, attempt, shard and revision. Checkout, dependency
installation, server startup and publication are not part of those intervals.
The memory selection governs PID and machine RAM without disabling task elapsed
time or CPU. A task may link only to its own execution's verified native
opening capture; measurement does not take a second fingerprint.

Host CPU remains machine-wide, including other work on the machine.
Whole-task shares use opening and closing counters. Each rolling sample reports its actual
interval and whether it spans the configured window; a short task can have no
full window, or no elapsed CPU ticks. Busy extrema mean user plus system
percentages across measured rolling windows. No wait is added to a task to
manufacture a reading. Observation instants use the real UTC clock and elapsed
time uses a monotonic clock, independent of a caller's frozen planning clock.

Process CPU is separate. It measures the added user and kernel CPU time between
two reads of the same PID and kernel start-time counter. Child-process CPU is
excluded; Linux guest time is not added twice. Counters stay integers until
subtraction, including values larger than JavaScript's exact number range.
Each process uses its own actual monotonic observation interval, not the
requested polling interval or the machine's observation time.

`processes.worker.cpu` and `processes.server.cpu` report the whole-task
`cpu_time_ms` and `percent_one_core`, with `cpu_interval_ms` beside them.
Sampled process `cpu_window` values use the same units over rolling windows.
One fully used core is 100 percent; a multi-threaded PID can exceed 100 percent.
Zero added ticks over a positive interval is a real zero, not unavailable.
Clock ticks are Linux CPU-accounting units. The fixed command
`/usr/bin/getconf CLK_TCK` resolves their rate lazily once per enabled Bun
process, with bounded output and the configured lifecycle deadline. This costs
one Linux system-tool invocation and no npm or Python dependency. The returned
`process_clock_ticks_per_second` records that verified rate or an unavailable
reason; the collector never assumes a rate when it cannot read one.
Very short intervals inherit the counter's clock-tick resolution.

PID CPU collection does not depend on RAM enablement. A missing process status
file makes its RAM unknown without discarding valid CPU counters from its stat
file. A counter reset or PID reuse remains unavailable in the whole-task CPU
result even after its raw sample leaves bounded history. The collector never
rebinds a reused PID. Machine idle time is shared unused time, not guaranteed
task growth capacity: these one-core process percentages do not claim a share
of a verified target affinity or CPU quota.

With machine RAM enabled, one `/proc/meminfo` read supplies each sample.
Host Probes keeps the first observation with the lowest `MemAvailable` and
the `MemTotal` from that same sample, even after the sample leaves bounded
history. Task Performance files both in KiB: `machine_memory_available_min_kib`
and `machine_memory_total_kib`. The latter measures RAM visible to the runner,
not a process allocation, cgroup limit or opening fingerprint. If capacity is
missing or invalid at that minimum, the minimum still stands and total is null;
the closing sample cannot supply a substitute. Council's verified task receipts
show the pair when known. The profile also retains the endpoint difference
in machine major page faults. Independently enabled process RAM
names the calling PID by default. An optional additional server requires an
operator-supplied PID and its kernel start ticks; there is no process search.
Start ticks are checked before
and after each status read. Exit, PID reuse and missing fields have explicit
reasons and null values. RSS is resident RAM; anonymous RSS is resident
anonymous memory. `hwm_lifetime` is Linux's process-lifetime high-water mark,
not a task peak. `sampled_rss_max_kb` is only the largest observed RSS, not an
exact peak. Process readings include all its threads and
other work in that process; they are not task-exclusive allocations.
An in-process caller also includes its collector-thread overhead.

The [generic task HTTP commands](host-probe-api.md) reuse this collector for
an explicitly pinned external target. In those results, `processes.worker`
names the supplied target, not the probe service. The ordinary TypeScript
wrapper still defaults to the actual calling PID.

For ready work, the launcher supplies one reading per distinct process, not
one per API route. Digest records the article worker, native model server,
machine listener, command supervisor, the optional private shard-memory
probe, text-analysis listener, its resource tracker, and each spawned pool
worker. The former text-analysis launch
wrapper is not a second process: the launcher runs the selected interpreter
directly. The label command has its own pre-ready observation. Its pinned
child is sampled before input and again before its parent reaps it; a
retained exit record can supply CPU but not RAM. A lazy pool worker registers
before its first request, so its CPU comparison starts at that observed
point, not at an invented zero. A missed endpoint leaves CPU null without
discarding a valid RSS sample.

Both Council judges record the scoring listener, native model server, shard
launcher, command supervisor and machine listener. Similarity's clustering
helper belongs to the earlier draw task, not the ready judge interval.
The machine listener hosts probing, fingerprinting and task recording in
one PID. Named process RSS can share pages with other processes and is never
added to estimate a task's memory charge.

The [private Linux workload-group reading](host-probe-api.md#private-workload-accounting)
is a third scope, alongside runner and PID readings. It uses the same
ready-work window but excludes the observer and counts CPU from descendants
that finished before the close. None of these scopes can substitute for another.

Profiles are locally validated transient metadata, separate from hardware
rows and request journals. Their business identity retains pipeline, task and
run only. The profile's top-level operation context identifies its execution,
operation and optional enclosing operation; the
[task API](host-probe-api.md#start) defines these fields and their native formats.
Start allocates it once and passes it into the measurement worker. Explicit
stop, expiry, process exit or reuse and shutdown retain that same context.
The genuine resource handle, process pins and all measurements remain separate.
Profiles contain no article text or paths. The
[operator API](../architecture/sources/feed-operator-api.md) defines the
fetch/parse boundaries.
Copying measures median read-plus-write throughput with two cache-sized
buffers; it does not measure L3 hit or miss counts and runs outside fetch/parse
CPU windows.

The HHEM workflow helper keeps Python's startup UUIDs and `startup_id` handshake
unchanged. It passes only pipeline, task and run into the native host identity,
then starts a local profile operation. Its existing machine projection contains
measurements, not a tracing link to uninstrumented Python work. The evaluator's
separate UUID correlation field and server telemetry response remain unchanged.

The separate default-off [cache probes](host-cache-probes.md) measure exact
last-level-cache read events with Linux perf and a native random-pointer-chain
working-set latency curve. Copy throughput is neither of those measurements.
Cache results are transient and do not add fingerprint fields.

RAM display uses decimal GB: 1 GB is 1,000,000,000 bytes. Linux proc `kB`
values remain KiB in the stored readings and are multiplied by 1,024 before
display. Free RAM and available RAM each show `X.XX GB / Y.YY GB total
(NN.nn% free)` or `(NN.nn% available)`. Available RAM includes reclaimable
cache; free RAM does not. The lowest observed available RAM describes only
sampled observations, never an assured whole-run minimum. Its percentage is
unavailable if the corresponding total was not retained.

Generic profile results retain explicit unavailable reasons, never zero
substitutes. Only their summarized readings are filed through Task Performance;
profiles do not add native host fields or ledger rows. The manual planner
report shows the host fingerprint separately; it does not report process or
machine RAM samples.

## Digest item windows and shard memory

Digest, Council, gardener and encoder comparison default to `typescript`;
`off` disables collection. Digest captures hardware once per runner and records
the model close separately in Task Performance. Native Work opens item
windows on the same owned machine listener; it does not start another service.
Without a verified window, the item still settles and the missing measurements
stay unknown.

The item watch opens immediately before model work and closes when the work
stage has finished that item's model and optional scoring work. Fetch,
extraction and time in the queue are not in this window. The
[versioned item command](host-probe-api.md#item-windows) uses the already
configured heartbeat interval for interior polls. Whole-item CPU busy and steal come from opening
and closing `/proc/stat` counters. Idle and I/O wait are not busy; steal is
separate and stays null if either endpoint lacks it. Guest time is not counted
twice and a reset invalidates that comparison. Busy minimum and maximum include
opening-to-first-poll,
adjacent polls and the whole-item share, not the last poll-to-close slice.
An item with no periodic polls still takes both endpoints.

The closing observation supplies one-minute load, worker and model RSS and
anonymous RSS, and available, total, cached and swap memory. Available RAM
minimum includes both endpoints and periodic samples. The model's reported
lifetime high-water mark takes the largest available endpoint, not a
per-item peak. Major faults are the difference between the pinned server's
endpoint counters; an absent or reset counter stays null. Linux start ticks
are checked around status reads, so a different process cannot supply
closing data. Item-health retains its byte units and existing null cells.
The legacy `python_rss_*` columns still carry the worker's process readings,
now from the native Work process. CPU and load remain active when memory
profiling is off.

The private shard sampler starts after model readiness and runs independently
of individual items. Work passes the model's verified process identity and
stops its sampler in process before closing the serving task. An early model
exit also closes the sampler. It reads available, total and committed RAM and records
the visible Python process count and resident memory from the same census.
`rss-samples.jsonl` keeps the aggregates and `python-procs.jsonl` the private
per-process census without executable paths or arguments. Job logs report
aggregates only. The same shard artifact and two-day retention apply; raw
model counters remain a separate measurement in the artifact. None of these
sample or census rows enters a ledger or an HTTP response. The sampler does
not read runner-group charge or its lifetime peak.

`config/host-probes.json` controls `shard_memory`: the 15-second interval
cannot observe shorter RSS spikes; the 8,192-entry scan limit makes a
census unknown rather than partial; the 16 MiB combined JSONL limit stops
the sampler before the next row group would cross it. The existing proc
byte bound and safety expiry also apply. Missing inputs
stay unavailable. An owned closing receipt seals the output without
rereading or scanning the artifact files. Memory off starts no shard sampler
and writes no memory artifacts.

## Controls and precedence

The normally selected shared file is `config/idhazh.json`. A workflow that
prepares a candidate configuration uses that selected configuration instead.
Scheduled and manual workflow runs both read that file for memory sampling.
"Shared" means these jobs read the same setting, not that data is sent elsewhere.
A major page fault is a memory page retrieved from storage, not an application
error or crash. Enabling collection attempts these readings; it does not make an
unavailable source measurable.

Table C - separate collection controls

| ID | Setting | Enables or stops | Does not control |
| --- | --- | --- | --- |
| C1 | `observability.memory_profiling_enabled` | Collect OS memory, major page faults and memory artifacts when true, the committed default | CPU/load, timing, identity, heartbeat, item health or memory copying |
| C2 | `observability.host_fingerprint: false` | Stop raw job fingerprint writes/probes | The complete resource monitor or per-item memory/CPU observations |
| C3 | Empty `host_fingerprint_bandwidth_jobs`, or zero `host_fingerprint_bandwidth_floor_mib` | Stop the copy benchmark | Other host observations |
| C4 | `observability.host_fingerprint_placement_enabled: false` | Stop placement metadata reads and leave those cells empty | Local host readings, the fingerprint row or task observations |

Placement metadata requires both the configured switch and the native capture
caller's `ask_placement` choice. Either false value skips only the external
read; local hardware and its ledger write remain available.

**Memory-copy measurements are opt-in per task.** Set
`observability.host_fingerprint_bandwidth_jobs` in `config/idhazh.json`.
The default is `[]`. Use the task name in this list to enable the benchmark for
that task; use `[]` to keep it off everywhere. The machine identity and core
hardware fields still record when the copy is off. An unselected task has
`memcpy_probe_mib=0` and an empty `memcpy_gib_s`. The buffer floor also disables
copying when it is zero.

**Any pipeline can record its task.** Capture opening hardware through
Host Fingerprints and file the closed observation through
[Task Performance](task-performance-api.md#record).
Pipeline and task names are separate validated strings, not workflow enums.
The caller owns publication and may omit either optional instrument.

New generic rows store `pipeline_name` and `task_name` as separate columns.
`job` names the actual workflow job when known and may differ from `task_name`.
Existing job-only rows keep their `job` values and remain readable.
Readers compare a legacy job's text value, not its Python enum identity.
The host and item-health ledgers join generic rows on date, run, pipeline, task
and shard; legacy rows join on date, run, job and shard. No historical row is
rewritten or relabelled.

The file envelope, which records who wrote a ledger file, has its own version.
Its pipeline and task columns are declared from envelope version `2026-10-12`.
The site check uses that version for added writer columns and the row's version
for its own fields. An older file can lack the added writer columns without a
rewrite; a current file cannot.

The Hardware page keeps generic host identity separate from the legacy job
field. Its fleet list combines pipeline and task only for display. A generic
host row covers a reported shard only when an item row matches its date, run,
pipeline, task and shard; otherwise the item-backed placement remains visible.

**It files by day, and that is the shape the read wants.** A host record only
earns its keep when somebody counts across many days, and a day tree is the
shape a bounded window can read (Guardrail #12).

**The item-health ledger can refer to a host row without copying its hardware.**
Generic rows join on date, run, pipeline, task and shard. Legacy rows use the
job and shard fields:

```sql
SELECT ih.item_id, hf.fingerprint, hf.cpu_model, hf.microcode, hf.flags
FROM item_health ih
JOIN host_fingerprint hf
  ON hf.date = ih.date AND hf.run_id = ih.run_id
 AND hf.shard = ih.machine_shard
 AND (
      (ih.machine_pipeline_name IS NOT NULL
       AND hf.pipeline_name = ih.machine_pipeline_name
       AND hf.task_name = ih.machine_task_name)
      OR (ih.machine_pipeline_name IS NULL AND hf.job = ih.machine_job)
 )
```

**What a machine WAS is here; what it HAD at the moment is on the item row.**
This table is taken once a job and holds the parts - the processor, its cache,
its flags. Memory moves inside a job, so it is sampled per item instead: six
`os_` columns on the item-health ledger carry what `/proc/meminfo` said, including
the lowest headroom seen while the model worked on that one item
([../architecture/sources/item-health.md](../architecture/sources/item-health.md#what-the-machine-had-against-what-a-process-held)).
Neither table repeats the other's cells.

Set `observability.memory_profiling_enabled` to false to disable OS process and
machine memory, major-fault, job-rollcall and runtime-memory artifact collection.
The command-line override is `--memory-profiling on|off`. False leaves memory
and fault cells empty with a disabled reason. It does not stop CPU/load
collection, process start-tick identity, heartbeat, the item census or the
separately controlled memory-bandwidth copy.

## Identity

| Column | Type | What it is |
| --- | --- | --- |
| `version` | date stamp | The schema generation this row was written under |
| `date` | `YYYY-MM-DD` | The run's date |
| `run_id` | run id | The run |
| `pipeline_name` | validated string? | The generic pipeline identity. Paired with `task_name`; both are absent on legacy rows |
| `task_name` | validated string? | The generic task identity. Paired with `pipeline_name`; both are absent on legacy rows |
| `job` | legacy enum or string, nullable | The actual workflow job when known; on older job-only rows it identifies the work too |
| `shard` | int, 0+ | The shard inside the task. A single-shard task writes 0 |
| `fingerprint` | 16 hex characters? | A digest over the hardware cells that do not depend on the execution |
| `fingerprint_version` | 1 or 2? | The digest algorithm; null exactly when the digest is null |

**`fingerprint` is countable only with `fingerprint_version`.** Native captures
use algorithm 2, which digests vendor, family, model, stepping, model name, L3
and watched flags only. Counts, target constraints, frequency, placement and
clocks are excluded. Existing algorithm 1 and 2 rows keep their original labels
and values; no historical row is rewritten or replayed. Consumers group by the
pair `(fingerprint_version, fingerprint)`; equal digest text under versions 1
and 2 does not establish continuity.

**The closed `job` vocabulary is for legacy rows only.** A generic caller stores
`pipeline_name` and `task_name` as separate validated strings and leaves `job`
null. The ledger combines the pair only when it needs one unique task key.

## What the processor is

Every cell here is the host's own report from `/proc/cpuinfo`. None of it is a
codename anybody recognised.

| Column | Type | What it is | What it is for |
| --- | --- | --- | --- |
| `cpu_model` | string? | The `model name` line | The label a person recognises |
| `cpu_vendor` | string? | `vendor_id` | Splits the fleet at the coarsest level |
| `cpu_family` | int? | `cpu family` | With model and stepping, names the part exactly |
| `cpu_model_number` | int? | `model` | The number, not the marketing name |
| `cpu_stepping` | int? | `stepping` | Two machines with one model name can differ here |
| `microcode` | string? | `microcode` | Moves under a fixed stepping, so a performance change with no other change shows up here |

**Two machines reporting the same `cpu_model` are not the same machine.** Four
draws all reporting AMD EPYC 7763 differed by 8.8 percent on decode. Family,
model and stepping are the columns that can say why, and `microcode` is the one
that moves without anything else moving.

## What the processor can do

| Column | Type | What it is | What it is for |
| --- | --- | --- | --- |
| `flags` | string | The watched instruction-set flags, sorted, space joined | **The cell that tracks prefill.** llama.cpp dispatches to a different kernel when the wider instructions are there |
| `cpu_physical_cores` | int? | Unique validated package/core pairs across online CPUs | Visible topology; unknown when topology is partial or contradictory |
| `cpu_logical_processors` | int? | Validated online CPU cardinality | Denominator for whole-machine load and busy processor-seconds |
| `cpu_allowed_processors` | int? | Online processors allowed to the measured target by affinity and effective cpuset | Target constraint, never the monitor's own mask |
| `cpu_quota_cores` | float? | Minimum finite target cgroup quota/period across visible ancestry | Fractional and separate from affinity |
| `cpu_quota_state` | `finite`, `unlimited`, `unavailable`? | Meaning of the target quota read | Distinguishes verified unlimited from unreadable and unmeasured |
| `cpu_target_measured_at` | UTC timestamp? | Frozen target-constraint capture | Null when no target was measured |
| `l3_cache_bytes` | int? | L3 as the kernel reports it | Ranges 32 MiB to 480 MiB across the fleet, and **it is what sizes the bandwidth probe.** Read it beside `memcpy_probe_mib` |

**`flags` holds only the flags in `WATCHED_FLAGS`**, which is a fixed tuple in
the contract: the AMX, AVX-512, VNNI, FMA and SSE entries an inference runtime
dispatches on. A raw `flags` line is two hundred words and most of it says
nothing about throughput. Adding one to the watched set is a code change and not
a schema change, which is the trade: the column stays a fixed width, and the
vocabulary lives in the contract rather than in the schema.

**An empty `flags` is a reading, not a gap.** The machine we draw most, the EPYC
7763, reports none of the watched AVX-512 entries at all.

`cpu_logical_processors` counts IDs in `/sys/devices/system/cpu/online`, so
sparse IDs count as processors and do not imply missing CPUs. A physical count
is recorded only when every online CPU has a valid package and core ID.
`cpu_allowed_processors` is the online intersection of the measured
process's effective affinity mask; that mask already includes its cpuset.
`cpu_quota_cores` is the tightest valid quota found from the process cgroup up
through its visible ancestors. A denied, missing or malformed ancestor makes
the quota unavailable rather than treating it as unlimited.

## What the processor will not tell us

**A host fingerprint contains no cache event counts or cache occupancy.**
The [optional transient instrument](host-cache-probes.md) attempts exact
last-level-cache events on the actual host. A denied or unsupported instrument
is unavailable, not a zero count. It does not change this persisted record.

Read on `ubuntu-latest` on 2026-09-20 by a dispatched job that ran the six
`/proc` and `/sys` reads below, on three draws of image `ubuntu-24.04`
20260907.300.1, kernel `6.17.0-1022-azure`. An AMD
EPYC 9V74 80-Core and an AMD EPYC 7763 64-Core answered all six reads
identically; an Intel Xeon Platinum 8573C answered the first two the same way.

```
$ cat /proc/sys/kernel/perf_event_paranoid
4

$ ls /sys/bus/event_source/devices/
breakpoint
kprobe
msr
software
tracepoint
uprobe

$ ls /sys/bus/event_source/devices/cpu/events/
-> no such directory

$ ls -d /sys/fs/resctrl
no resctrl

$ grep -om1 rdt_a /proc/cpuinfo
no rdt_a

$ grep -om1 cqm_occup_llc /proc/cpuinfo
no cqm
```

Those draws did not expose a usable hardware counter source. That observation
does not settle another image or pool, and a single named sysfs directory is
not a portable capability test: some processors expose different PMU names.
The optional instrument attempts its exact events and reports the actual
tool, permission or event refusal. It never changes `perf_event_paranoid`,
requests elevated counter privileges or alters kernel security.

**Cache occupancy through the resource-director interface is gone the same way.**
`/sys/fs/resctrl` is not mounted and `/proc/cpuinfo` carries neither `rdt_a` nor
`cqm_occup_llc` - which is what a host keeps to itself when it isolates tenants.
Even where it answered, the reading would vary by draw, because the L3 sizes
recorded above span 32 MiB to 480 MiB, so it could not be compared across a run.

**What this reading cannot settle:** whether a different runner image, or a
different pool, would answer differently. It names the image and the kernel it
read, so the next person can tell whether they are asking the same machine.
Three draws across two vendors answering identically is the reason it is written
down once rather than retaken per draw.

## Why the model server's memory mark reads lower than it did

`llama_rss_peak_bytes` on the item row is `VmHWM` for the model server, and one
server serves a whole shard - so a figure that goes down from one item to the
next says something is wrong. It goes down in every shard. **Almost all of that
is the rows being read in an order the mark was never taken in, and the small
remainder is the kernel's own rule for what `VmHWM` prints.**

Measured 2026-09-20 over the whole committed `state/item-health/` tree by
[`backend/utilities/server_memory_mark.py`](../../backend/utilities/server_memory_mark.py)
- 1,250 rows carrying the mark, over 28 day files and 68 jobs. Exact counts over
committed files, so no spread.

| Rows read in this order | Pairs | Falls | Jobs with a fall |
| --- | --- | --- | --- |
| `item_started_at` - where the fetch loop reached the item | 1,182 | 277 | 68 of 68 |
| `item_ended_at` - where the mark was read | 1,182 | 15 | 13 of 68 |

**The row carries two clocks and they are two different orders.** The work stage
fetches every item and then runs the model over them sorted by source length, so
`item_started_at` is the fetch loop's order and the mark is read one statement
before `item_ended_at` is stamped. 1,144 of the 1,250 rows sit at a different
position under the two. Read on the fetch clock, 95 percent of the falls are an
item's mark compared against an item whose mark was taken later.

**The 15 that survive are the kernel, not a restart.** Every one of them has the
server holding within 0.75 percent of the resident set it held on the row
before - a restarted server has given the weights back and reads a fraction of
12 GB - and every drop is a whole number of 4 KiB pages, between 136 KiB and
620 KiB. Meanwhile the server's current resident set falls in 324 of the same
1,182 pairs, worst drop 566 MB, so the machine is taking pages back from it all
the time.

`VmHWM` is the larger of the current resident set and a stored mark the kernel
refreshes only when the process itself gives memory back. It never reclaims
into that stored mark. So a resident set that climbs, gets read, and is then
reclaimed before any unmap records it leaves the next read lower than the last
one. The archive shows the outside of that rule directly: the mark reads below
the current set on 0 of 1,250 rows, and equals it exactly on 298.

**What this reading cannot settle:** the row does not store the server's process
id or start-time counter, so old rows cannot be checked again for process
identity. New reads validate both while collecting; a restart or reused PID
leaves the affected cells unknown. This still says nothing about how much of
the mark is weights against working memory - there is no per-region reading
here.

**The committed rows are not wrong; the column's description was.** Every value
is what `/proc/<pid>/status` printed at that item's two boundaries, highest of
the two. What was wrong was the sentence beside it, which said "peak resident
memory of the model server over the item" - it is not scoped to the item, and it
is not a peak that only rises.

## What the machine was doing when we asked

| Column | Type | What it is | What it is for |
| --- | --- | --- | --- |
| `cpu_observed_mhz` | float? | Mean valid `cpu MHz` sample across online processors | A point sample, never a sustained rate; legitimate legacy averages migrate here |
| `cpu_reported_max_mhz` | float? | Maximum validated `cpuinfo_max_freq` policy value with full online coverage | Reported hardware maximum, never inferred from the observed sample |
| `boot_seconds` | float? | Uptime when the probe ran | A small number is a freshly started machine with a cold page cache; a large one was pooled and handed to us. **Every machine drawn so far is the first case**: 156 s to 2,277 s, median 227 s, over 65 rows |
| `memcpy_gib_s` | float? | Large-block copy rate, bytes read plus written | **Decode is bandwidth bound and this is the only bandwidth reading anywhere** |
| `memcpy_probe_mib` | int? | The buffer each side of the copy used, as used rather than as configured | Says whether `memcpy_gib_s` measured memory or cache |

**`memcpy_probe_mib` is why `memcpy_gib_s` can be trusted.** A buffer that does
not clear `l3_cache_bytes` measures cache, and reads several times higher than
memory. The two columns sit side by side so nobody can read one for the other,
and `observability.host_fingerprint_bandwidth_floor_mib` sets the floor - **zero
switches the probe off and leaves the rate empty**, which is different from a
rate of zero.

**The probe sizes itself against the machine, from 2026-09-20.** The buffer is
the larger of that floor and
`observability.host_fingerprint_bandwidth_cache_multiple` times the L3 this
machine reports, so a part with more cache than anybody has drawn cannot quietly
turn the reading into a cache reading. There is no longer a sentence here asking
a person to raise a constant when a bigger part arrives. What it costs: on a
machine reporting 480 MiB the probe holds two buffers of 960 MiB, so 1.9 GiB of
the runner's 16 GB, taken before the model server starts.

**The console grades a committed row by that same value, and withholds the rate
of a row that falls short of it.** One number rather than two, because a probe
and a page holding separate copies of it could disagree, and the page would then
refuse a row the probe wrote correctly. A withheld rate is not printed at all:
the card says what buffer was used against what cache, how many times it was, and
how many times it had to be.

**A row divides `memcpy_probe_mib` by `l3_cache_bytes` to grade its own rate**,
and rows written before that date do not survive the division. Measured
2026-09-20 over the 60 rows then committed under `state/host-fingerprint/`,
exact counts over committed files and therefore carrying no spread:

| L3 reported | Buffer / cache | Rows | Rate, min / median / max GiB/s |
| --- | --- | --- | --- |
| 32 MiB, AMD EPYC 7763 | 16.00 | 52 | 29.40 / 40.39 / 48.57 |
| 48 MiB, Intel Xeon 8370C | 10.67 | 1 | 25.02 |
| 260 MiB, Intel Xeon 8573C | 1.97 | 4 | 21.96 / 23.17 / 26.42 |
| 480 MiB, Intel Xeon 6973P-C | 1.07 | 3 | 24.44 / 25.08 / 26.08 |

The buffer is 512 MiB on all 60, so the seven rows in the last two lines are the
ones a reader cannot grade. **Their rates are the seven slowest of the 60, not
the fastest**, which is the opposite of what a cache-resident buffer would do -
so the undersized margin is a reason to distrust those figures rather than
evidence that they were inflated. The likelier reading is that these two Xeon
parts are simply slower per allotted processor than the EPYC 7763, and the
probe cannot say so while its own buffer is in question.

## Where the platform put us

| Column | Type | What it is |
| --- | --- | --- |
| `vm_size` | string? | The platform's own name for this machine size |
| `vm_location` | string? | The region |
| `vm_zone` | string? | The availability zone, where one is published |
| `vm_fault_domain` | string? | The fault domain, which separates one rack from another |
| `runner_name` | string? | The runner label the platform gave the job |
| `measured_at` | timestamp? | When the probe ran |

These four come from the host metadata service on a link-local address. **They
are the placement decision in the platform's vocabulary rather than ours**, which
is the only way to ask whether "a lottery" is really "which pools we draw from".
A machine that does not answer records nothing, which is every developer machine.

## Retained model readings

Older host records may contain model observations from the runner's server
startup log or its final `GET /metrics` body. New serving observations live
in Task Performance, not in hardware captures. Digest and Council file one
model-serving row per owned llama-server lifetime. Each lifetime serves one
worker shard in one attempt. The producer uses the verified closing loopback
`/metrics` response from that process, not per-request output or logs.

| Column | Type | What it is | What it is for |
| --- | --- | --- | --- |
| `model_load_ms` | float? | Historical-only: milliseconds between the server's legacy `loading model` and `model loaded` markers (included context setup); null on new model-serving rows | Preserved for older host-fingerprint records. Not an exact weights-load time, and no longer scraped from server logs |
| `llamacpp:prompt_tokens_total` | int? | Prompt tokens llama-server counted reading, cached tokens excluded | Checks the item ledger's own reading: `sum(input_tokens) - sum(cached_tokens)` |
| `llamacpp:prompt_seconds_total` | float? | Seconds llama-server counted reading prompts | Denominator for measured prompt throughput |
| `llamacpp:tokens_predicted_total` | int? | Number of tokens llama-server counted generating | Numerator for measured generation throughput |
| `llamacpp:tokens_predicted_seconds_total` | float? | Seconds llama-server counted generating tokens | Generation time, not the elapsed lifetime or a request stopwatch |
| `llamacpp:n_tokens_max` | int? | Council's closing context high-water mark | Largest observed prompt-plus-generation sequence in a single slot, not the configured context window |

Task Performance stores the series names exactly as the server exports them.
Quote them as SQL identifiers, for example `"llamacpp:prompt_tokens_total"`.
The old host-fingerprint prompt fields are only a historical fallback.

In the pinned b12359 server, the post-decode hook takes the maximum of the
previous value and every slot's sequence length. The metric state in the
pinned `tools/server/server-common.h` starts at zero. A scrape resets only the
prompt and prediction rate buckets, not the maximum. The closing scrape holds the process-lifetime peak,
including any known-answer calls, not the last request's length or a sum across
slots. An absent, invalid or still-zero counter leaves the cell null. The
configured window remains in [the model preset](../concepts/config/model-file.md).

Generation totals are finite, nonnegative and recorded as a pair on
model-serving rows only. A missing, incomplete or invalid pair stays null
without discarding a valid prompt pair. Zero is a reading; it is not a
substitute for missing data. No generation rate is stored. To derive tokens
per second, use a complete pair from the same capture with positive generation
seconds. For a selected run, attempt and model, sum the tokens and seconds
over the usable shards and divide total tokens by total seconds. Do not
average shard rates, take cells from different captures, or add retries.

The [Hardware publication contract](../architecture/publishing/console-machine.md#what-may-not-be-pooled)
defines when a prompt pair with positive seconds can supply Speed. The old
broad startup interval is not an exact weights-load value; see the
[model boundary](../architecture/summarize/model-boundary.md#what-proves-the-two-sides-agree).

### Council judging throughput and throttling

The content-similarity worker files `drawn_pairs_per_minute` on its judge
Task Performance row. The numerator is drawn pairs with both readings returned,
including written grammar refusals and disagreements. The denominator is
monotonic wall time from the first admitted draw-loop iteration until the loop
ends. It includes waiting on requests that time out, unreadable pairs encountered
in the loop, and periodic verdict writes, but excludes startup, the pre-loop
known-answer pairs, and the final verdict write. No admitted iteration or no
positive elapsed time means null. This rate is not decoder tokens per second.

The same worker samples its Linux cgroup v2 `cpu.stat` at those loop boundaries.
`cgroup_nr_throttled` counts throttling events added during the interval and
`cgroup_throttled_usec` records the added throttled microseconds. These are
group-wide deltas, not per-process CPU time or a share of wall time. Both are
null if either sample is missing, the cgroup changes, or a counter decreases.
The loop readings are not whole-work CPU or RAM; those use the ready-work
interval and bracket verification and local export as well as inference.

## Identity names

Generic pipeline and task names are validated lowercase strings, not enum
members. This lets another pipeline use the same writer without changing a
shared vocabulary. The trade-off is that the schema checks their shape, not
whether a pipeline exists. Legacy `job` values remain readable and retain their
closed vocabulary where it applies. Hardware values stay open because vendors
and cloud providers can add them without notice; rejecting a new value would
discard the reading the fingerprint exists to capture.

`flags` is a fixed set - `WATCHED_FLAGS` - stored as a space-separated string
to keep one column. Its full vocabulary lives in the contract.

## Design rationale

**A hardware capture identifies the machine, not the work.** Task Performance
measures the named work, so one opening file can support several task
observations without being rewritten. Unmeasured historical capacity remains
null. Placement is optional and its failure cannot discard local hardware.
The API creates no host index; publication remains the caller's responsibility.

**The independent collector shares the existing persistence stack.** Zod
validates caller context and the full host row; the existing
`packages/ledger-file-writer` supplies identity, typed Arrow columns, Parquet
WASM serialization and atomic persistence. There is no second Parquet
implementation or HTTP framework. The cost is installing the existing Arrow
and WASM runtime assets with this operator tool; none enter the browser bundle.
The service's direct Arrow/WASM development dependencies support independent
readback tests, not a second writer. TypeScript and Bun declarations are
development-only costs.

**A transient CPU sample retains the complete observed interval.** The Bun
response keeps steal as a fifth bucket rather than hiding it inside idle or
renormalizing the four requested buckets. The service reuses Zod for local
validation and Bun's native HTTP server; there is no extra server framework
or browser bundle. TypeScript and Bun type declarations affect development
installs only.

**A task record describes only the task that took it.** A collector does not
claim that its runner measured another pipeline or task. The caller decides
where to place the shared ledger and which exact writes its publisher commits.

The recorder accepts separate pipeline and task names plus a shard. Those
columns form the generic identity; a unique ledger unit combines them only
where a single key is required. Old job-only rows keep their original identity.
The task observation links to the verified opening's unit without sharing its
identity. Each write is immutable; readers settle attempts using the rules in
[Persistence](../architecture/contracts/persistence.md#the-two-identifiers).

**Platform placement is an independent opt-out.** A deployment can stop the
external request in its selected config; a caller can also opt out for one
task. Neither setting stops local collection or ledger writes.

## See also

- [../concepts/telemetry.md](../concepts/telemetry.md) - the instrument as a whole, and the two finer grains this sits beside.
- [pipeline-cost.md](pipeline-cost.md) - the instrument log.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #10 (a number carries its hardware) and Guardrail #12 (a growing read declares itself).
