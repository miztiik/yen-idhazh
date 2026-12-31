# Serve pipeline APIs

**Last Updated**: 2026-12-25

Which independently owned local servers run pipeline work on this machine?
`services/serve-pipeline-apis` hosts a native-built application through one
local HTTP server per task. The native API packages assemble their existing
Hono handlers; shared hosting supplies the Bun listener and its lifetime.
It is build-time operator tooling, not a backend for the published site.

## Listener authority

`config/hono-server.json` is each server group's only address and
supervision source.
Tasks capture that validated file in their private startup data. HTTP input,
headers and environment values cannot select another destination. Internal
planning requests use the owned listener address, never the incoming Host
header.

Table A - Listener settings

| Id | Field | Default and meaning |
| --- | --- | --- |
| A1 | `version` | `2026-12-23T23:00` adds the track-topics listener. The `2026-12-23T15:30` live telemetry map, the `2026-12-23T13:00` pages publication map and earlier maps retain their own groups; an older map cannot name a group it did not declare. `assembly` is not a runtime alias. |
| A2 | `listeners.<group>.hostname` | `127.0.0.1`; only this loopback address and `::1` are accepted. |
| A3 | `listeners.planning.port` | `8787`; retains the planning address. An occupied port fails startup without adopting or stopping its listener. |
| A4 | `listeners.machine.port` | `8788`; separates machine operations from the former planning listener. |
| A5 | `listeners.delivery.port` | `8789`; gives the existing delivery task its own address. |
| A6 | `listeners.top-stories.port` | `8790`; isolates Top stories selection on its own listener. |
| A7 | `listeners.guardrails.port` | `8791`; isolates polluted-input canary execution, planted-canary picking and result persistence, and judging on its own guardrails listener. |
| A8 | `idle_timeout_seconds` | The existing 30 seconds; each `ApiApplication` declares `idleTimeoutMode` (`"bounded"` keeps the 30-second cutoff with no opt-out callback, while `"per_request_opt_out"` exposes `disableIdleTimeout` / `beginPlanning` / `beginDelivery` to validated long-running routes). |
| A9 | `supervision.readiness_timeout_ms` | The existing 30000 milliseconds; startup and owned-child readiness must finish within this wait. |
| A10 | `supervision.shutdown_timeout_ms` | The existing 10000 milliseconds; allows graceful application and worker cleanup before forced exit. |
| A11 | `supervision.forced_exit_timeout_ms` | The existing 5000 milliseconds; bounds confirmation after killing only the spawned child. |
| A12 | `listeners.corpus.port` | `8792`; isolates article harvesting and its leased publication operation. |
| A13 | `listeners.similarity-judge.port` | `8793`; isolates prepared Content Similarity scoring in its own job-local process. |
| A14 | `listeners.text-encoder` | Keeps port `8796` and its existing model startup and cleanup deadlines in the listener override; other groups retain the shared defaults. |
| A15 | `listeners.faithfulness-scorer` | Port `8797`; the job-local faithfulness scorer declares its own model-loading (`180000` ms) and drain (`150000` ms) deadlines in the listener override. |
| A16 | `listeners.search-encoder.port` | `8798`; the search-vector encoder's own job-local listener. It has no supervision override, so the shared waits apply. Its [task wrapper](../architecture/text-encoder.md#running-a-command-under-it) waits the readiness wait for a ready process, the shutdown wait for it to drain, and gives its command the forced-exit wait to leave after a stop signal. |
| A17 | `listeners.digest-publisher` | Port `8799`; the owned Publisher gets 60 seconds to close instead of the shared 10. The extra window lets it retain cancellation evidence and drain the machine listener, without extending the publication retry budget. |
| A18 | `listeners.gardener.port` | `8800`; the Gardener's own job-local listener. It has no supervision override, so the shared waits apply. |
| A19 | `listeners.llama-serving` | Port `8801`, separate from the native model socket. Retains the shared model startup probe's ten-minute allowance and Summary Eval's fifteen-second graceful stop before forced exit. |
| A20 | `listeners.pages-publication.port` | `8802`; the Pages publication API's own job-local listener, with the shared waits. |
| A21 | `listeners.live-telemetry.port` | `8803`; the live telemetry API's own job-local listener, with the shared waits. |
| A22 | `listeners.track-topics.port` | `8804`; the [topic service](track-topics-api.md)'s own job-local listener, with the shared waits. |

The native loader requires an explicit group and validates the exhaustive map
before selecting its address. Missing or unknown groups and duplicate
hostname/port pairs fail before spawning. Ports are committed values, not
environment overrides or arithmetic derived from another listener.

These waits retain their previous effective values. Native startup packets
capture the shared controls under `server.supervision`; missing controls fail
validation before spawning. Feed settings and top-level machine startup fields
provide no fallback.

Extraction, parser limits, host instruments, profiling, ledger registration
and output validation stay with their existing modules. Their standalone
commands retain their own listener settings; those settings do not choose the
workflow address. No new collector, endpoint-specific process or proxy is added.

## Explicit task groups

The feed package's `scripts/serve-feed-apis.ts` receives planning or feed
delivery startup; `services/data-delivery/src/serve-delivery-api.ts` receives
standardized delivery startup; the probe package's
`src/api/serve-machine-apis.ts` receives machine startup; the Top stories
package's `src/serve-top-stories-api.ts` receives Top stories startup;
`services/digest-publisher/src/serve-digest-publisher.ts` receives Publisher startup;
`services/gardener/src/serve-gardener.ts` receives Gardener startup, whose role
selects the routes it mounts;
`services/model-guardrails/scripts/serve-guardrails-api.ts` receives guardrails
startup; `services/harvest-corpus/src/serve-corpus-api.ts` receives corpus
startup; `services/pages-publication/src/serve-pages-publication.ts` receives Pages
publication startup; `services/live-telemetry/src/serve-live-telemetry.ts` receives
live telemetry startup. Each native entry validates its complete private packet and builds
the application under the shared child lifetime. The caller selects the
trusted entry and fixed group before startup, not through an API request.
There is no shared native entry or request-selected import.
`src/declare-api-identity.ts` declares the group vocabulary once. Each native
application has its own lifecycle entry and configured listener; adding a
group does not add application-specific dispatch to the shared host.

The workflow and its task programs order work, call APIs and check results.
Shared hosting does not orchestrate a pipeline or define its tests. Another
workflow can reuse the machine entry without feed code or changes to hosting.
New API routes require code in the package that implements them, not only
workflow YAML. That package supplies startup and readiness checks,
request/control byte limits, awaited cleanup, safe diagnostic decoding and
evidence validation. The workflow selects its trusted entry; shared hosting
must not import the API implementation.

Table B - Route groups

| Id | Group | Native modules and lifetime |
| --- | --- | --- |
| B1 | `planning` | Planning and its fetch/parse/collection/stage routes only; no machine inputs or controllers are initialized. |
| B2 | `machine` | Fingerprint, sampling, task-profile, cache probe and [task recording](task-performance-api.md) share one listener; planning and delivery are absent. |
| B3 | `delivery` | Either the feed planner delivery handler (`services/feed-ingest-plan`) or the standardized data-delivery service (`services/data-delivery`); no collection inputs or model batches are loaded. |
| B4 | `top-stories` | Native Top stories selection and its read-only health check only; no digest assembly or publishing handlers are mounted. |
| B5 | `guardrails` | Native model-guardrails routes (`services/model-guardrails`): canary runs, planted-canary picking and result persistence, judging and a read-only health check. A listener mounts the routes its mode needs ([routing reference](api-routing.md#current-model-guardrails-family)). No planner, machine or delivery handlers. |
| B6 | `corpus` | Native [harvesting](harvest-corpus-api.md), with either scratch preparation or one leased harvest and publication, plus health and generated schemas. Starts no planner or model listener. |
| B7 | `similarity-judge` | Prepared Content Similarity scoring only (`services/content-similarity-judge`); no publishing, draw preparation, or model startup. |
| B8 | `text-encoder` | [Text-only CPU embeddings](../architecture/text-encoder.md); private native readiness, schema and encode routes. |
| B9 | `faithfulness-scorer` | The job-local [faithfulness scorer](../architecture/evaluation/digest-faithfulness.md): one bounded CPU model session behind scoring routes, with a read-only health and schema ([routing reference](api-routing.md#current-faithfulness-scorer-family)). |
| B10 | `search-encoder` | [384-wide search vectors](api-routing.md#current-search-encoder-family) on the committed on-device model, in its own process beside the text encoder; private native readiness, schema and encode routes. A [task wrapper](../architecture/text-encoder.md#running-a-command-under-it) starts it for one command and hands that command its binding in the environment; no address crosses, because the caller takes it from this listener map. |
| B11 | `digest-publisher` | One leased [publication or check-only command](api-routing.md#current-digest-publisher-family) per owned child. HTTP disconnect does not interrupt the admitted operation; closing the owner's pipe cancels it and waits for its terminal evidence. |
| B12 | `gardener` | The job-local [Gardener](gardener-api.md): its owner starts one child per workflow job, and the role it starts with decides which routes that child serves ([routing reference](api-routing.md#current-gardener-family)). All five roles are served: plan, run-tasks, publish-fingerprints, history-check and history-rewrite. When a role is asked to measure its work ([plan](gardener-api.md#measure-the-plan), [shard](gardener-api.md#measure-a-shard), [append](gardener-api.md#publish-the-control-evidence), [check](gardener-api.md#check-whether-the-squash-is-due), [rewrite](gardener-api.md#rewrite-the-history)) its child also starts the `machine` listener as a child of its own. A route that can outlast the idle timeout opts out of it request by request, as B11's does, and the shard owner asks the writer for the workflow commands a runner reads beside each relayed task event ([the seam](#diagnostics-and-current-task-evidence)). |
| B13 | `llama-serving` | One leased [model inference API](api-routing.md#current-llama-serving-family) around one verified native child. The task owns both lifetimes; a trusted command receives the lease and admitted identity but no address. |
| B14 | `pages-publication` | The [Pages publication family](api-routing.md#current-pages-publication-family): decides from CI and deployment evidence read through `gh` and Git trees, and records each finished run; its workflow entry starts one child per job. |
| B15 | `live-telemetry` | The [live telemetry family](api-routing.md#current-live-telemetry-family): builds and pushes the intraday snapshot and records each run; each workflow step starts one child. |
| B16 | `track-topics` | The [topic service](track-topics-api.md): topic maps, topic names, event digests and new-story assignment, with the encoder and llama bindings its job provides. |

Each application forwards its current native JSON; it adds
no identity aliases or response wrapper. The existing
[planner APIs](../architecture/sources/feed-operator-api.md) and
[profile commands](host-probe-api.md) retain their own validation, operation
metadata and resource handles. CloudEvents are diagnostic envelopes, not
wrappers around each HTTP command.
The planner prefix is declared once as `PLANNER_API_PREFIX`
([routing reference](api-routing.md#current-planner-and-delivery-family)). Its
[document and article identities](../architecture/sources/feed-operator-api.md#independent-fetch-and-parse-endpoints)
and [combined response controls](../architecture/sources/feed-plan-runner.md#entry-points-and-controls)
also apply on this shared listener.
The [shared feed suffix declarations](../../packages/common-contracts/src/declare-feed-api-paths.ts)
give planning `get-feed-planner-health` and delivery `get-data-delivery-health`
distinct native checks beneath that prefix. The
[routing reference](api-routing.md#current-planner-and-delivery-family)
owns the complete operation list. Shared process health is not either native check.

`GET /api/2026-11-05/get-api-health` returns the exact child's startup nonce, PID, configured port,
group, enabled modules and enablement. The supervisor compares the private
readiness packet with the spawned PID and invocation, then verifies this
uncached HTTP result and the selected module's native identity. Planning also
checks the captured run, attempt, UTC clock, revision and operation context.
A socket or a log line is not readiness. A disabled
instrument still returns its native disabled result; it is not a fabricated
measurement.

Readiness contains only the selected module. Each start has a fresh nonce,
which identifies that application instance separately from its observed PID.
The readiness adapter passes the verified identity and trusted origin to the
supervisor and caller without reconstructing them from a log or socket.

The shared parent supervisor and child lifetime detect early exit and enforce
the invocation's validated startup, drain and forced-exit waits. Native adapters
retain their own readiness and failure checks. Cancellation, stop signals and
parent-pipe loss close the owned application. Shutdown aborts admitted requests, awaits module cleanup,
closes profile workers and parser work, and reaps only the owned child.
Original work failure and cleanup failure remain separate.
The supervisor also reads the child's remaining diagnostics before closing its
mirror. A child already observed to exit, including by signal, keeps its
original exit failure without a duplicate shutdown failure. A nonzero
shutdown of a live ready child remains a cleanup failure even when the caller
already failed; separate pipe, diagnostic and reap failures are still reported.

Stopping or restarting one server closes only its own application, workers
and private pipe. A sibling retains its process identity and completed native
results; explicit cancellation of their enclosing task can stop both.
Profile requests still name the measured PID and kernel start ticks. The
machine API process is not substituted for that subject.

## Run log

Every workflow that runs these APIs sets `IDHAZH_RUN_LOG` to a file that keeps
events whole, one JSON object a line. Each job uploads it for 7 days as
`run-log-<job>-<random>`
([upload action](../../.github/actions/upload-run-log/action.yml)). The shared
logger is optional. It is the functions in
[`write-event-line.ts`](../../packages/common-contracts/src/write-event-line.ts)
and [`write-log-line.ts`](../../packages/common-contracts/src/write-log-line.ts):
`writeEventLine` appends the event to the run log and then prints it,
`writeLogLine` and `writeLogText` print plain text. Code that logs another way
works as before, and its lines stay out of the run log. A child whose lines its
parent reads gets no run log: the parent records each line it relays, so each
event is kept once. Without the variable, as in tests and local runs, no run log
is written. The path is set by the job that uploads it, not by config, so a file
nobody uploads is never written.

Once the run log holds an event, the console shows the short form that
`config/run-log.json` describes. `console` is `short` or `whole`;
`short_omits` names the envelope fields, or `data.<name>` fields, to leave out.
If the file is broken, the process warns once and prints whole lines.
A short line holds the time, the type, the data and the rest of the envelope,
without omitted or null fields:

```text
{"time":"2026-12-25T02:31:07.120Z","type":"hono.server","group":"gardener","severity":"info","phase":"ready","duration_ms":340.675027}
```

A line that is not a CloudEvent, or that the run log could not keep, is printed
whole. Parents reading a child, per-group server logs and the run log always get
the whole event.

## Diagnostics and current-task evidence

The supervisor streams brief accepted CloudEvents to stderr and the same
append-only file:

```text
hono-server_<group>_<yyyy_mm_dd>_<run_id>_<attempt>.log
```

The date is the UTC run-start day. `run_id` is the platform run identifier,
not the planner's date-prefixed business identity or the startup nonce.
Local callers use their existing invocation identity and attempt one.
Restarting a group in the same run appends a fresh start event. Different
groups never share a current mirror.
`src/declare-event-source.ts` supplies `/services/serve-pipeline-apis` for new
listener lifecycle, request and request-failure events. Delivery has its own source.
The [identity contract](../architecture/contracts/identity.md#native-api-support)
defines which historical sources the readers accept.
The existing common-contracts helpers allocate and validate event and operation
metadata without a tracing provider, exporter or global active context.

A child writes its diagnostics to a temporary file that the supervisor reads
while the child runs and once more after it exits. A pipe is not used: before
1.3.14, Bun could end a child's stderr stream early while the parent read another
stream, which dropped every later line without a word, and a file keeps every
line however the runtime handles streams.

A server that runs other servers relays their events too. The writer passes a
nested server's lifecycle events on unchanged, and the host's decoder adds the
events its own nested servers emit: the Publisher admits those of the story,
machine and delivery servers it runs.

Server diagnostics contain startup, readiness, stop, safe error codes and
observed lifecycle facts, but no process IDs. Private readiness, supervision,
profiling and current-task evidence retain their existing process identities.
The application warning or failure reason is recorded in `data.code`, not an
HTTP status or process exit value. Null means no reason was supplied; it does
not prove success. `data.server_name` is the fixed `hono-server` protocol tag,
not a per-service setting.
Validated terminal article diagnostics are a narrow exception to the lifecycle
projection: the writer emits and mirrors the original accepted
[`ArticleFailureDiagnosticSchema`](../../packages/common-contracts/src/schemas/article-failure-diagnostic.schema.ts)
CloudEvent unchanged. Its occurrence ID, UTC time, planner source and actual
operation carrier are preserved, including full safe native quality and
extraction evidence. Invalid terminal records emit `CHILD_DIAGNOSTIC_INVALID`
without copying their content. The
[planner log contract](../architecture/sources/feed-operator-api.md#structured-operation-logs)
owns this current-only subtype.
Other failed planner progress is relayed as the current-only
[`planner.workflow-failure`](../../packages/common-contracts/src/schemas/planner-workflow-failure.schema.ts)
envelope. The producer selects the safe facts before relay. The supervisor
checks the planner source, UTC run identity, attempt and operation against
the owned planning task, then emits the same occurrence and trace to stderr
and the mirror. Invalid evidence remains visible as `CHILD_DIAGNOSTIC_INVALID`
without its content. Only the shared Hono exception handler emits
`typescript_api_request_failed`; planner failures do not use that event or its
`API_OPERATION_FAILED` code. [Feed failure diagnostics](../architecture/sources/feed-failure-diagnostics.md)
owns the retained facts.
A group that runs on a runner that reads workflow commands from a step's output
(the Gardener's shard owner) may pass `annotateEvent` to the supervisor. For each
native event the child relays, the writer then writes the command lines the callback
returns just before and after the event's own line on stderr, so each lands where its
event does. The commands are never mirrored into the log file, which holds events
only, and only native events are annotated: a group that passes nothing writes no line
it did not write before.
Delivery completion retains the
[verified receipt](../architecture/sources/feed-operator-api.md#safe-persist-http-delivery).
Its `run_id` and attempt come from the actual delivery request, not the
supervised task. Its group remains `delivery` and phase remains
`operation_completed`. Severity and nullable duration, exit code and safe code
keep their existing validation and defaults.

The native delivery handler creates the complete event before relay. Its request
`context` appears in completion data and supplies the CloudEvent carrier without
allocating another operation. The writer
preserves its execution, operation, optional parent and trace state, and
required input links under the
[shared identity contract](../architecture/contracts/identity.md#4-native-typescript-event-and-operation-metadata).
Missing or invalid context and unknown relay fields emit
`CHILD_DIAGNOSTIC_INVALID`; they never fall back to supervision.
Lifecycle diagnostics keep their supervision operation and exclude
`operation_completed`. Saved task evidence, event types and the server name
are unchanged. Process IDs remain outside completion data.

Native packages supply typed, validated events to the shared mirror. The feed
decoder validates delivery completion/failure and terminal article events,
then delegates machine events to the probe package. Fingerprint's
`./diagnostic` export validates `host_fingerprint_completed` and
`host_fingerprint_failed`; probe's `./diagnostic` export validates
`host_probe_completed`, `host_probe_failed`, `host_probe_cleanup_failed`,
`host_probe_body_cleanup_failed` and `task_profile_failed`; Top stories'
`./diagnostic` export validates `top_stories_selection_completed` and
`top_stories_selection_failed`. Their safe data
contains only native status, command/outcome, safe counts/timings or the
declared failure code, never article text, a host row, profile, measurement or
path. A handled command does not claim that a measurement was available.

Shared hosting validates its own `typescript_api_request_failed` subtype,
with only `API_OPERATION_FAILED` in its data, and writes one
`api_request_completed` event for every request it answers, health checks
included: the group, method, path, status and duration, on the caller's trace.
A path that is not plain route text is recorded as null, and no query, header or
body is recorded. Shared hosting imports no native package.
Accepted native envelopes are mirrored unchanged, including source, occurrence
ID, UTC time, carrier and data. Invalid or unknown types produce
`CHILD_DIAGNOSTIC_INVALID`, not a replacement event. Every API in the
[native support matrix](../architecture/contracts/identity.md#native-api-support)
constructs its own application events. The relay accepts native application
envelopes, not plain packets that require a new occurrence to be constructed.
Only the declared private profile/control transports remain separate.
Article reports recognize rejection markers only in server lifecycle events;
a native delivery code with the same spelling does not create an evidence gap.
Ordinary planner failures still use the body-free lifecycle projection.
Private startup/control
packets remain on stdout. Article bodies, prompts, model output, secrets,
raw headers and raw exception text are not server-log fields.
Routine task-profile reports are validated with the native measurement model,
retained in task evidence and omitted from normal server logs. Explicit stop
also returns the native API result. Server shutdown interrupts an active
profile without that HTTP reply, so its real cancelled outcome, closure reason,
operation identity and measurements remain in the evidence and report after
the manager clears its entries. A successful measurement is not a server error.

An open, write or close failure marks the file mirror unavailable and emits
one explicit safe stderr warning. It does not fail useful API work. There is
no log quota, rotation worker or custom retention policy. Actual request,
process and cleanup failures still fail the task.

Each task writes its current observation atomically to the named
`hono-server-planning.json`, `hono-server-machine.json`,
`hono-server-delivery.json` or `hono-server-top-stories.json` in the disposable
run directory.
`src/server-evidence.ts` owns the versioned envelope. The probe package's
`src/api/create-machine-server-evidence.ts` binds it to the real native profile
validator for both machine and feed readers. Current `2026-11-07` evidence
requires the configured listener, nullable verified identity and captured
profile-report array. The reader also accepts `2026-11-04` evidence with its
original unqualified filename and version; absent profile reports mean none
captured, not a successful empty measurement. Missing old listener or
application identity remains unrecorded. Unknown or malformed versions fail
validation rather than falling through to the legacy shape. Reading never
rewrites a saved file.

Each invocation replaces only its group's current observation. Completed
output, sibling observations and already retained reports are not deleted.
These files are same-run evidence, not committed ledgers, request journals or
restart stores. Restarting an application loses its old in-memory handles.

Table C - Evidence meanings

| Id | Field | Meaning |
| --- | --- | --- |
| C1 | `startup`, `startup_ms` | Observed ready or failed outcome, and elapsed milliseconds until readiness or startup failure. Missing observations stay unavailable. |
| C2 | `shutdown`, `exit_code` | Observed stop, forced exit or cleanup failure, with the actual child exit status when known. |
| C3 | `log_filename`, `log_available` | The identity-checked role filename and mirror availability at the last saved observation; an existing partial file can still be retained. |
| C4 | `error_code`, `cleanup_error_code` | The original work/start failure and a separate cleanup failure, when present. |
| C5 | `reported_profiles` | Native profile results observed before exit, once per execution/operation pair. No reports means none captured, not proof no profiles ran. Full samples and unavailable reasons retain their native meaning. |
| C6 | `listener`, `identity`, `pid` | Configured address, nullable verified application readiness and actual observed child PID. A ready identity must agree with the group, PID and port; failed startup invents no identity. |

The feed report reads these outcomes, including failed startup. Artifact
preparation retains available evidence and logs without requiring a successful
planner response. Its terminal-article reader reads only these distinct named
mirrors, not a directory listing or latest-file search. A partial mirror can
supply complete validated records with an explicit evidence-gap notice.
Failure/cancellation uploads use platform retention defaults.
Hard runner termination cannot guarantee a final report or upload.

## Design rationale

Native construction reuses the real Hono planner and delivery applications and
machine handlers. Feed-ingest-plan owns planning and delivery assembly;
host-probes composes the existing fingerprint and profile implementations.
Shared hosting imports none of them in production or dependency metadata.
The dependency check bundles every export in the shared package manifest and
the named host tests. New exports are checked without maintaining a second list.
Named native contract tests compose their real applications. Typed construction arguments carry the application, failure policy,
diagnostic decoder and bound evidence validator without a plugin framework.
Only validated JSON-shaped controls cross the private process pipe.

Server groups, not endpoint counts, define process ownership. Independent
planning and machine processes need distinct listeners on the same address;
a shared caller-facing port would add a proxy and another lifecycle.
Finite fingerprint capture closes its machine task before planning starts,
without introducing a resident monitor or changing the measured subject.
Hono and Zod remain existing tool dependencies. Host-probes adds the shared
hosting and fingerprint installation closure and the already locked Hono
version for composition; published-site bytes are unchanged. Existing
standalone tools retain their own listener controls; workflows select the
native entrypoint for their task.

An optional model gets its own server group, not a route family inside a
required model's application. One application marks itself failed on any
request failure and then refuses every work route, so a search-vector failure
inside the text encoder's application would stop story clustering. The search
encoder therefore has its own group, listener and lease.

Envelope validity alone does not establish payload safety. Normal mirrors
accept only known event types validated by their producing component; shared
contracts do not enumerate applications or bypass their strict payload models.

Process ownership is established by private control data, not a copied ID in
a diagnostic line.
Preserving the validated article event avoids assigning its failure to the
server's supervision operation or losing the measured cause in a generic error.
Delivery results need their own payload because completion describes a request,
while lifecycle events describe the server that receives it.

Event producer URIs and private control identifiers identify the existing
protocol, not a source directory. Their names stay unchanged when the source
moves so current readers and recorded observations retain their meaning.

## See also

- [Run the isolated feed workflow](../how-to/run-feed-ingest-plan-test.md)
- [Gate commands](../how-to/run-the-gates.md#independent-typescript-packages-and-services)
- [Host measurements](host-metrics.md)
- [Native identity contract](../architecture/contracts/identity.md)
