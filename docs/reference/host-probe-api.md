# Measure and record a completed task

**Last Updated**: 2026-12-14

Which local HTTP commands measure and record an operator-owned task?
The Bun host probe includes PID CPU and optional process and machine RAM.
Optional [cache probes](host-cache-probes.md) attach exact last-level-cache
events to this same handle lifetime; their separate latency command measures
an owned native benchmark, not the caller's task CPU.
It samples until explicit stop, process exit, process reuse, service shutdown
or the declared safety expiry. CPU windows and polling cadence do not end
a task. [Measurement scopes and units](host-metrics.md#whole-task-typescript-samples)
define what the returned numbers mean.

## Listener and trust

Run `bun run src/index.ts --serve` in `services/host-probes`.
The listener accepts only configured loopback addresses, `127.0.0.1` or
`::1`. This is operator tooling with no authentication, not a published-site
backend. Requests with a browser `Origin` header are refused.

The feed workflow uses the same native handlers through the
[independent machine API server](serve-pipeline-apis.md), alongside
fingerprint routes but separate from planning. The probe package's
`src/api/serve-machine-apis.ts` also assembles the machine-only application for
summary evaluation without feed source or feed settings. It composes the real
fingerprint and profiling implementations; shared hosting owns only their
listener and process lifetime. The explicit machine listener and shared supervision
waits come from `config/hono-server.json`. The standalone command above retains
its own listener controls.

The composed listener accepts hardware captures on the
[dated fingerprint route](host-metrics.md#independent-fingerprint-api-and-cli).
A workflow launch supplies the accounting days, revision, run, attempt, pipeline,
shard and actual job. The listener refuses a capture outside that execution.
The fingerprint's job names the runner; a completed task may have a different
task name and must link to the runner's verified opening file.

A command gets this listener from one of two launchers, which start it, wait until
it answers, run the command and stop it afterwards.
`src/api/run-recording-task.ts` also records the command's task performance, and it
runs the command even when the listener does not start, so a telemetry fault never
fails the work. `src/api/run-listener-task.ts` is for a command that needs only the
listener's routes, such as the [source-text API](source-text-api.md): it never runs
the command unless the listener answered, and when the listener does not start it
prints the cause and exits 1. Neither launcher passes
on an `IDHAZH_MACHINE_API_*` value it did not set. The listener-only launcher sets
none, because several Python modules start recording when that origin is present.
A listener-only command finds the listener at `listeners.machine` in
`config/hono-server.json`. Two commands that run together would contend for that
port, so a job wraps one command at a time.

Task commands require UTF-8 JSON and `Content-Type: application/json`.
Unknown fields fail. No command accepts a path, executable, URL, proc root
or process name to search. Task names, identity and
PID pins must come from the operator, never fetched article text.
Linux writes process identity and counters to `/proc/<pid>/stat`.
The operator supplies both the requested PID and its kernel start ticks,
the process start-time counter in that file.
The start ticks distinguish a reused PID from the original process.

`GET /api/2026-11-05/sample-host` remains the independent single-interval machine
CPU/RAM command. It neither creates a task handle nor obeys the task-profile
enable switch. Its existing response and one-shot CLI remain unchanged.

## Start

`POST /api/2026-11-05/start-task-profile` accepts:

```json
{
  "identity": {
    "pipeline_name": "operator-task",
    "task_name": "parse-document",
    "run_id": "operator-run"
  },
  "target": { "pid": 4242, "start_ticks": "12345" },
  "server": { "pid": 4243, "start_ticks": "12346" }
}
```

These example pins are not live identities. `server` is optional. It names
one additional process explicitly; it does not search for a model server.
The target owns the task profile. Its CPU and RAM appear under
`processes.worker`; the optional server appears under `processes.server`.
The probe's own PID is not substituted for the requested target.

For an owned shard, `inventory.processes` adds up to 16 launcher-supplied
`{role, slot, pin}` entries. A slot identifies one instance within its role.
Pins and role/slot pairs must be distinct; a null pin reserves an unavailable
reading. A named target shares its existing sampler. `inventory.incomplete`
marks an inventory already truncated or missing at the caller.

An inventory with `accept_late: true` admits
`POST /api/2026-12-11/register-task-process` with the active `handle` and a
`process` entry for a `text-analysis-worker`. Registration returns `registered`
only after its opening sample, or `closed`, `conflict`, or `overflow`. An
identical retry keeps the original sample. Overflow keeps earlier observations
and marks inventory coverage partial. Item windows do not accept this command.

Digest work and Council judge callers request private accounting with
`measure_task_cgroup: true`. This cannot select a group. Only the trusted
command supervisor's private startup control can supply group identity.

The identity requires only nonempty pipeline, task and run strings.
It is business metadata, not a durable replay key.
Each successful start creates a new, unguessable UUID `handle`.
Success returns HTTP 200 with `status: "started"`, that `handle`,
the verified `target`, `expires_at`, a UTC instant, and the allocated profile
operation described below.
The caller starts its actual work only after this response.

An enabled start allocates one operation context, the identifiers and
relationships for this measurement. Its top-level `traceId` is a nonzero
32-character lowercase hexadecimal execution ID. Its `spanId` is a nonzero
16-character lowercase hexadecimal operation ID. A valid incoming W3C
`traceparent` header makes the profile a child of that operation: it retains
the execution ID and stores the caller's operation ID as `parentSpanId`.
The shared codec also preserves valid `tracestate` as `traceState`.
A missing or invalid carrier starts a fresh execution and omits the parent.
`links` is empty because a profile consumes no completed operation result.
These fields describe the profile only; they do not enable runtime tracing.

Native commands and profiles accept only the current shape. There are no
old-field aliases, historical conversions or foreign UUIDs in this identity.

The target PID and start ticks are checked before collector startup and again
in the collector's opening observation. A stale or unverifiable pin returns 409.
A caller that aborts startup receives no usable handle; the collector is
closed before startup cleanup returns. Failed startup releases its reserved
capacity.

## Stop

`POST /api/2026-11-05/stop-task-profile` accepts:

```json
{
  "handle": "c80a7d40-7821-4454-b118-669eb8f5f290",
  "outcome": "success"
}
```

`outcome` is `success`, `error` or `cancelled`. Stop while the target is
still alive to obtain its closing CPU counters. The reply has HTTP 200,
`status: "stopped"`, the `handle`, `end_reason` and validated `profile`.
Concurrent and repeated stops return the same result while retained;
the first closing event owns the result.
The returned `profile` carries the exact top-level operation metadata allocated
at start. Stop uses only the genuine resource `handle`; missing, invalid or
different tracing headers do not replace the profile's operation.

Normal HTTP stop uses `end_reason: "explicit_stop"`. A target exit or PID
reuse closes the profile as `cancelled`, with `owner_exited` or `pid_reused`.
Safety expiry uses `cancelled` and `expired`, not successful full-task
completion. Service shutdown uses `cancelled` and `service_stopped`.
No close operation signals or kills an observed target or server.

Start and stop return `cache_counters` beside the unchanged CPU/RAM `profile`.
Both cache flags default to false. Counter refusal remains explicit and does
not stop CPU/RAM profiling. The cache result retains its own actual interval.
`POST /api/2026-11-05/measure-cache-latency` accepts only `{}` and creates no task handle.
Its native-tool, concurrency, body-time and working-set bounds are defined in
the [cache reference](host-cache-probes.md).

The transient command's completed handles exist only in this service process.
A restart loses its handles. CPU/RAM metadata may be returned by this API,
reported through the existing TypeScript callback or written to structured
stderr; recording the evidence is a separate command. A ready-work caller
does not combine an automatic or mismatched close with its own timer. It
files [timing without that profile's resource readings](task-performance-api.md#time-a-task)
instead when the recording listener is still available.

## Private workload accounting

The Digest work job prepares one fresh cgroup v2 child before starting the
text-analysis service or model. The same pre-exec launcher admits these
processes and the article worker. The Council command supervisor prepares one
child before launching the shard; the native model and either scoring
listener inherit membership. Checkout, dependency installation, the machine
listener and its command supervisor stay outside. Admission is checked
against the pinned work processes, the cgroup and mount namespaces, and the
owned directory at both ends. Retired descendants are counted by the kernel,
not rediscovered by PID. No request can move a process or supply a group path.

The ready-work stop returns `profile.task_cgroup` separately from the
runner-wide and named PID readings. Null means no group observation. A
bounded `reason` with null readings means accounting was attempted but
could not be proved. When verified, `usage_usec` is the group CPU delta,
and `nr_throttled` and `throttled_usec` are the private group's own paired
throttling deltas. They do not measure an ancestor's shared throttle events.
The tightest visible `cpu.max` is a quota and period in microseconds;
the effective CPU-set count is not a quota. Finite, unlimited and unknown
limits are distinct, and unknown counters are not measured zeroes.

`memory_baseline_bytes` and `memory_current_bytes` are opening and closing
`memory.current`. They include charges established before readiness, such as
resident model allocations, plus file cache and kernel memory charged to
that group. Previously cached files charged elsewhere are not transferred.
`memory_peak_bytes` is exact only when the collector resets `memory.peak` at
opening and reads through the same file descriptor at close. Otherwise the
largest sampled charge is a `sampled_lower_bound`, or null without a charge
sample. The kernel's lifetime peak is not an interval peak.
`memory.max` is a hard limit; `memory.high` is a reclaim and throttling
threshold, not an OOM limit. Neither charge nor either limit is runner
available RAM. Memory off leaves these fields null without disabling CPU
accounting or touching the group's memory files.

`config/host-probes.json` controls `task_cgroup.enabled` and bounds the
ancestor walk with `task_cgroup.max_ancestors`. A delegated parent can
permit direct creation and admission. On hosted Linux, the launcher can
also use passwordless `sudo` only for named operations on the newly created
child and to admit the waiting shell; the workload itself keeps its UID.
If the parent does not expose a controller, or setup or admission is
denied, group fields degrade without retrying work. Cleanup removes only
the empty owned group; it never kills group members.

## Design rationale

An owned child keeps every existing parent limit in force. Creating a
transient service in a sibling system slice, enabling controllers on shared
ancestors, or moving unrelated runner processes would change what is being
measured and could change the budget. The instrument leaves unavailable
readings null rather than making those changes or reading the parent's totals.
Linux does not let a populated non-root cgroup enable domain controllers for
its children. On such a runner the private child's CPU usage can still be
available when its throttling and memory charge are not.

## Item windows

The digest selects the item-only mode with
`POST /api/2026-11-26/start-item-profile` and
`POST /api/2026-11-26/stop-item-profile`. Start takes the same identity and
process pins as the generic task command, plus the digest's configured
`waiting_heartbeat_seconds`. Zero means endpoints only. The optional
`memory_profiling_enabled: false` can narrow the listener's job selection;
the request cannot enable memory or turn on the instrument. The model
server's pin comes from its launcher, not a search for a running model.

Start returns its operation, `status`, `handle`, UTC `expires_at` and
`version: "2026-11-26"`, without process details. Stop takes the same
`{handle, outcome}` as the generic command. It returns a versioned `profile`
with the original operation and identity, outcome, end reason and flat
`cells` for the unchanged [item-health row](../architecture/sources/item-health.md).
An item handle cannot be closed through the generic route, or vice versa.
The same capacity, expiry, process pinning and repeated-stop rules apply.
This mode returns no raw samples, starts no cache counter, and does not
report a generic profile or write Task Performance. Shard memory diagnostics
have no HTTP command.

## Record

The [Task Performance API](task-performance-api.md#record) records a completed
measurement on the same listener. Host Probes only supplies resource readings.

## Native command diagnostics

All commands follow the
[native API event standard](../architecture/contracts/identity.md#native-api-support).
After an actual result, `host_probe_completed` contains only the command name
and outcome. For transient commands, `handled` means the command returned its
native result, not that a measurement was available or that the profiled task succeeded.
Disabled start/stop creates no collector, handle or measurement.

An enabled start uses the real profiler operation for its event. Successful
and repeated stops use that same retained operation, ignoring conflicting stop
headers. Ordinary requests derive a child from a valid incoming carrier or a
root otherwise. Safe failure events contain only their fixed code; body cleanup
uses the receiving request, background profile failure uses its session, and
service cleanup uses its owned lifetime operation.

Full `{event: "task_profile", profile}` reports remain the existing private
callback/child transport and task evidence. They are excluded from normal
event mirrors. Native diagnostics never copy profiles, PIDs, counters,
request bodies, exception text or paths. The one-shot CLI keeps its native
sample on stdout and emits the corresponding safe event on stderr.

## Bounds and failures

`config/host-probes.json` owns these controls. Without an instrumented job
launch, the task instrument remains default-off; RAM follows the
[measurement controls](host-metrics.md#whole-task-typescript-samples).
Neither CPU windows nor polling intervals limit task lifetime.

Table A - task HTTP bounds

| ID | Control | Default and effect |
| --- | --- | --- |
| A1 | `task_profile.max_profile_handles` | 16 entries total, including starting, running, closing and completed profiles. Reservation precedes asynchronous startup. |
| A2 | `task_profile.profile_handle_ttl_ms` | 21600000 milliseconds, or six hours, for the explicit HTTP safety expiry; completed results are retained for at most another such period. `expires_at` exposes the task deadline. |
| A3 | `max_request_body_bytes` | 16384 bytes, or 16 KiB, per JSON command, including streamed bodies. |
| A4 | `task_profile.lifecycle_timeout_ms` | 10000 milliseconds, or ten seconds, for collector startup and one closing deadline that includes shutdown and asynchronous reporting. It does not limit task duration. |

New starts remove expired results, then the earliest-started completed result
when space is needed. Active profiles are never evicted. Completed results
can therefore disappear before their retention deadline. An expired task
still returns its cancelled result while that result is retained.
Expiry uses elapsed time from a monotonic clock, not changes to the UTC wall
clock. A longer task needs an explicit configuration change before starting.
GitHub still kills a hosted job at six hours.

Both task commands return `status: "disabled", reason: "configured_off"`
with HTTP 200 when the instrument is off. No host read, clock-rate command,
worker or handle is created. Body validation still applies.
No profile operation is allocated. The native command event still carries
its receiving-request operation.

Invalid JSON or controls return 400; oversized bodies return 413.
Stale process pins return 409, occupied active capacity returns 429,
and an unknown or evicted handle returns 404. A stopping service refuses
new starts with 503. Unexpected collection or report failures log an error
and return 500, not a successful profile. Missing individual measurements
stay null with a reason; a real zero PID CPU interval remains zero.
The owned collector is terminated before a report callback is awaited.
A callback that never settles fails stop and shutdown at the closing deadline.
All responses are uncached.

Table B - native probe event payloads

| ID | Event type | Strict data |
| --- | --- | --- |
| B1 | `host_probe_completed` | `operation`: `sample`, `start-task-profile`, `stop-task-profile`, `start-item-profile`, `stop-item-profile` or `cache-latency`; `outcome`: `handled` or `disabled`. |
| B2 | `host_probe_failed` | `code: "HOST_PROBE_FAILED"` |
| B3 | `host_probe_cleanup_failed` | `code: "HOST_PROBE_CLEANUP_FAILED"` |
| B4 | `host_probe_body_cleanup_failed` | `code: "HOST_PROBE_BODY_CLEANUP_FAILED"` |
| B5 | `task_profile_failed` | `code: "TASK_PROFILE_FAILED"` |
| B6 | `host_probe_completed` | The machine listener relays Task Performance recording with `operation: "record-task-performance"` and `outcome`: `written` or `skipped`. |

## Embedded use

The existing `profileTask` wrapper still pins the actual calling PID by
default. `startTaskProfile` also accepts an explicitly pinned `target` and
optional `server`. Its session exposes `target`, `expires_at`, `settled`
and an idempotent `close(outcome, end_reason)` method. `operation` holds the
context allocated at enabled start. An optional `parent` in the profiling
options supplies an enclosing operation through the shared contract;
without one, start creates a root. The collector receives that allocated
context and returns it unchanged rather than allocating another operation.
`settled` returns
either the validated profile or an explicit error, including automatic
closure. The ordinary wrapper has no HTTP safety expiry and closes only
when its work settles.

An embedded HTTP caller must await the handler's `close()` on service
shutdown. The ordinary host-probe service does this through `stop()`;
its CLI also handles stop signals. Startup reservations, active collectors
and pending closes are included. There is no feed-planner or GitHub
dependency in this lifecycle.

`createSampleHandler(config, probeContext, report, diagnostics)` keeps full
profiles on `report` and safe native events on `diagnostics.writeEvent`.
The optional `diagnostics.lifetimeContext` identifies service cleanup;
request and profile operations remain separate and are passed explicitly.

## Design rationale

The commands reuse the independent task collector so synchronous work cannot
block polling. A bounded in-memory maintainer prevents concurrent starts from
oversubscribing capacity, retains idempotent stops and owns cleanup.
Explicit pins prevent process-name discovery and PID reuse from changing
what a profile measures. Expiry bounds abandoned handles without presenting
an incomplete task as a successful full-task observation.
Item mode shares that lifecycle but keeps only the two endpoints and the
running extrema; generic rolling samples answer a different question.
The resource handle and the profile operation remain separate: the handle
addresses retained control state, while the operation identifies the measurement.
The record command has its own schema so an added saved column cannot
silently become a caller input. A verified retry compares the actual
measurements, not the format stamp, so it can return the original file.
The existing common-contracts package supplies validation and the W3C codec.
Its pinned OpenTelemetry API and core libraries affect tool installation only;
they add no tracing provider, exporter or published-site bytes.

## See also

- [Host measurements](host-metrics.md)
- [Fetch and parse operator API](../architecture/sources/feed-operator-api.md)
- [Native instrument checks](../how-to/run-the-gates.md#independent-typescript-packages-and-services)
- [Serve pipeline APIs](serve-pipeline-apis.md)
