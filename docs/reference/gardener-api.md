# Gardener API

**Last Updated**: 2026-12-22

How does a workflow job ask the Gardener to do one piece of its work, and which of its routes exist today?

`services/gardener` owns the service. It follows the shape of the
[digest Publisher](api-routing.md#current-digest-publisher-family): a job runs one
small owner program, the owner starts one child HTTP server on a loopback port
over a private startup pipe, the owner sends that child one command with a
secret header, reads the reply and stops the child. Nothing about it is a
long-running service, and the published site never calls it. The
[listener reference](serve-pipeline-apis.md) owns process lifetime, readiness and
evidence; this page owns what the Gardener adds to them.

Only the planning route is implemented. The plan job runs it through the owner,
which also times it and keeps evidence of its run
([measure the plan](#measure-the-plan)). The other four routes are declared so
their roles and paths are fixed, and they answer 404 until their jobs move
([what a wake does](../architecture/publishing/idhazh-gardener.md#a-wake-in-order)).

## Roles decide what a process serves

A child is started for one role, the job step it works for, and serves only that
role's route. Health and schema go to every role. A route that is not on the
role's list is a 404 even when it is declared, so a process started for one job
has no code path to another job's work: a shard process can never reach the
history rewrite.

Table A - Routes

| Id | Role | Method and path | Today |
| --- | --- | --- | --- |
| A1 | `plan` | `POST /api/2026-12-21/plan-gardener-shards` | Served. |
| A2 | `run-tasks` | `POST /api/2026-12-21/run-gardener-shard` | Declared; 404. |
| A3 | `publish-fingerprints` | `POST /api/2026-12-21/publish-gardener-fingerprints` | Declared; 404. |
| A4 | `history-check` | `GET /api/2026-12-21/get-corpus-squash-due` | Declared; 404. |
| A5 | `history-rewrite` | `POST /api/2026-12-21/rewrite-corpus-history` | Declared; 404. |
| A6 | every role | `GET /api/2026-12-21/get-gardener-health` | Served. |
| A7 | every role | `GET /api/2026-12-21/get-gardener-schema` | Served. |

Health returns `{version, status, role, pid, command_accepted}`. The owner checks
that the role and the process id are the ones it started and that no command has
been taken. The schema is an OpenAPI document derived from the Zod contracts for
the routes of that role only, so it can neither list a route the role is not
served nor drift from the contracts.

## The lease and what a request must pass

The owner makes a 256-bit random lease for each start and sends it to its child
only inside the startup message. Every request carries it in
`x-idhazh-gardener-lease` (64 hexadecimal characters). The child checks it with a
constant-time comparison before it looks at the path, so an unauthorised caller
learns nothing about which routes exist.

Table B - Admission, in the order it is applied

| Id | A request that | Status | Notes |
| --- | --- | --- | --- |
| B1 | lacks the lease, carries a wrong one, names another host, or has a browser `Origin` | 403 | Checked first. |
| B2 | names a path the role does not serve, an unknown path, a trailing slash or a query string | 404 | Matching is exact. |
| B3 | uses another method than the route's | 405 | `Allow` names the one method. |
| B4 | arrives after a command was taken, or while one is being read | 409 | One command for each child. |
| B5 | has a body over `max_request_bytes` | 413 | Refused before the route runs. |
| B6 | has a body that is not JSON, or is not sent as `application/json` | 422 | The command stays unused. |

Each of these carries the refusal code `INPUT`. A body that was read whole is the
command, whatever it says: a body the route then finds invalid is refused as
`INPUT` and the child will not take another. Every reply the child writes is sent with
`Cache-Control: no-store` and carries the trace of the request, as a child of the
owner's.

## Refusals

A refusal is `{version, status: "refused", code}`. Two codes name one thing more, and
no other code may. `UNCONFIRMED` names the commit it was landing
(`candidate_commit`). `CONFIG_REFUSED` names the committed file that broke and the
one rule it broke (`declaration: {file, rule}`), and every one does, so no route
can refuse a config without saying which.

Table C - Refusal codes

| Id | Code | Status | Meaning |
| --- | --- | --- | --- |
| C1 | `INPUT` | 422 | The command, or the request that carried it, is not acceptable. |
| C2 | `CONFIG_REFUSED` | 422 | A committed config or declaration is missing, unreadable or breaks its contract. Names the file and the rule, as `declaration`. |
| C3 | `CHECK_REFUSED` | 422 | A check before or after a shard's tasks refused the shard. |
| C4 | `LISTING_FAILED` | 502 | The commit's files could not be listed. |
| C5 | `DELIVERY` | 502 | A commit could not be delivered. |
| C6 | `CANCELLED` | 503 | The owner left before the work finished. |
| C7 | `UNCONFIRMED` | 500 | A push could not be confirmed either way. |

The plan route returns C1 and C2 only; the others belong to the routes still to
come. A refusal quotes no text the process read: the file is a path this
repository's layout or the config's own checked task name makes, and the rule is
a word or an id from a closed set, so a word of a committed file never reaches a
reply or a log.

### What a refused config names

`file` is the committed file, from the repository root with POSIX separators:
`config/gardener/config/idhazh_gardener.json`, `config/gardener/<task>.json` for a
task the config names, or another config file a Gardener step reads, such as
`config/data-delivery.json`. The task name has already passed the config's slug
rule, so no text of a file makes the path. The schema refuses a `file` that is not a
`.json` path under `config/`, and one that is absolute, climbs with `..` or holds a
backslash.

`rule` is one of five spellings, and never a sentence. The schema refuses one with
a space, a quote, `::` or a line break, and one that is not on the closed list, so
none can be sent.

- `missing`: nothing is there to read, no file or a folder in its place.
- `unreadable`: the file is there and could not be read.
- `not-json`: the bytes are not UTF-8 JSON. The parser's own message is dropped,
  because it can quote the text it stopped at.
- `<code>@<path>`: the file parsed and its contract refused it. `<code>` is the
  validator's issue code, such as `too_small`, `invalid_type`, `invalid_union`,
  `unrecognized_keys` or `custom`. `<path>` is the dotted keys the contract declares
  down to the fault, with the position of a list item left out and a key the file
  made up, one a record holds such as a name under `series`, shown as `*`. A fault at
  the top of the file has no keys, so it reads `unrecognized_keys@`.
- One word of the closed list of hand-written rules: `not-an-object`,
  `not-a-whole-day-count`, `window-not-days`, `window-before-first-day`,
  `ledger-registry-breaks-contract` and `ledger-not-raw-and-compact`. A reader
  that checks a rule by hand, where no contract names it, has one word for the rule,
  and two keys that break the same rule share its word. The list is
  `HAND_WRITTEN_RULES` in `declare-gardener-refusals.ts`, and a word is added there
  and to the table in the Gardener config page.

For example `too_small@window.value`, `custom@monthly_keep_days`,
`invalid_key@series.*` and `not-a-whole-day-count`. Only the first fault of a file is
named, and the rules it can name are listed in
[Gardener config](../concepts/config/idhazh-gardener.md#what-the-loader-refuses).

## How a child is started

The startup message is validated by the same schema on both sides, and a
mismatch fails before any listener opens. It carries the shared listener and run
controls (`server`, `run`) and these fields:

- `role`, and `group`, which is always `gardener`.
- `nonce`, the readiness identity of this start.
- `revision`, the 40-character commit the checkout is at, read by the owner from
  the runner.
- `today`, the wake's UTC day. The owner reads the clock once; a child never
  reads it to decide anything.
- `writesAllowed`, which is `false` for the plan role: it writes nothing to the
  repository or a remote, and the evidence of its own run stays in its private
  directory.
- `control`, `{run_id}` or `null`: the control run id the plan is measured under, or
  `null` when the plan is not measured ([Measure the plan](#measure-the-plan)).
- `directory`, the private output folder, relative to the checkout with POSIX
  separators. An absolute path, a drive letter or a backslash is refused.
- `lease`, as above.

Paths and addresses enter here and nowhere else. The child also re-reads the
committed listener for the Gardener in `config/hono-server.json` and refuses a
startup whose address differs, so neither a request nor the environment can move
it. Only the `plan` role has a startup today; a role without an implementation is
refused by the schema.

## Plan the shards

`POST plan-gardener-shards` takes `{dispatch: {event, telemetry_proof, force}}`
and returns `{version, status: "planned", plan, history_allowed}`. The `plan` is
the one the pure planner makes from the committed config and the declarations it
names; `history_allowed` is false when a telemetry-proof dispatch narrowed the
matrix. The route judges the dispatch before it reads any declaration. A dispatch
that forces a proof, a body the contract does not declare, or a flag that is not a
boolean is `INPUT`; a config or declaration that is missing or breaks its
contract is `CONFIG_REFUSED`, naming the file and the rule.

## Measure the plan

When the plan startup carries a `control` run id, the plan route times its own
planning with `runMachineTelemetry`, the shared elapsed-time recorder of the
[Task Performance API](task-performance-api.md#time-a-task), and keeps what it
leaves as one bundle. The route starts the machine listener as a child of its own
process, captures the opening fingerprint of the runner, times only the planning
and files one `workflow-task` row: pipeline `gardener`, task `plan`, outcome
`success` when the plan was made, `error` when a refusal or a crash ended it and
`cancelled` when the owner stopped waiting. The identities are the ones the Python
wrapper filed: the opening is job `plan`, task `plan`, producer
`telemetry.silicon`; the task reading has no job and producer `host-probes`. The
evidence day is the day of the control run id, never the clock, so a run that
crosses midnight keeps one day. The reading is elapsed time only: the machine's and
the worker's CPU and RAM cells are null, where the Python wrapper profiled its own
process.

The owner asks for the measurement only when the runner prepared the machine
runtime (`IDHAZH_MACHINE_APIS_READY` is `true`) and the workflow named the control
run in `RUN_ID`, `<UTC day>-<GITHUB_RUN_ID>`. A `RUN_ID` that is not a real day
followed by this run's own id is `INPUT`, refused before any child starts; an absent
one means no measurement. When the runtime is not prepared the plan is the same plan,
unmeasured, and on an Actions runner the owner says so on stderr with
`::warning title=Task Performance::Machine API runtime was not prepared`, never on
stdout.

Table D - The bundle a measured plan leaves, under `backend/var/gardener/plan/`

| Id | Path under the folder | What |
| --- | --- | --- |
| D1 | `control/machine-receipts/<day>/plan-0-host-fingerprint.json` | The receipt of the opening: the writer identity and the one file it hashed. |
| D2 | `control/machine-receipts/<day>/gardener-plan-0-task-performance.json` | The receipt of the task reading. |
| D3 | `control/state/raw/<ledger>/<YYYY>/<MM>/<DD>/<file_id>.parquet` | The two native files the receipts name, byte for byte as the listener wrote them. |
| D4 | `machine-state/` | The listener's private state root. It is not part of the bundle. |

The names and layout are the ones the Python verifier of the publish job reads. A
file is copied into the bundle and read back through the same check a verifier
applies (`read-control-evidence.ts`; in Python, `machine_evidence.read_receipt`),
and only then is its receipt written, so no receipt names a file that failed it.
The bundle folder is made by its first file, so it exists exactly when it holds
evidence. A plan that is refused still leaves its bundle, with an `error` row.

Measuring never changes the plan. In every case below the planning runs once, the
reply is the unmeasured reply byte for byte and the exit status is unchanged.

Table E - What fails while measuring, and what the run does

| Id | What fails | What the run does |
| --- | --- | --- |
| E1 | The runtime is not prepared | Plans unmeasured; the warning above on stderr; no bundle. |
| E2 | The machine packages cannot load | Plans unmeasured, with `GARDENER_CONTROL_MEASURE_FAILED`; no bundle. |
| E3 | The machine listener cannot start | The planning runs unmeasured, with `GARDENER_CONTROL_MEASURE_FAILED`. |
| E4 | The opening fingerprint is switched off in config | The task reading is kept alone, unlinked; nothing is said. |
| E5 | The opening fingerprint fails | The task reading is kept alone, unlinked, with `GARDENER_CONTROL_FINGERPRINT_FAILED`. |
| E6 | The reading cannot be recorded | The plan's answer stands, with `GARDENER_CONTROL_MEASURE_FAILED`; no bundle. |
| E7 | A file cannot be kept in the bundle | The answer stands, with `GARDENER_CONTROL_RETAIN_FAILED`; files kept before it stay, each verified. |
| E8 | The owner stops waiting | The reading is filed `cancelled`, as far as it can be. |

A measured plan also starts, waits for and stops the machine listener, so the owner
adds a measurement tail to `plan_timeout_ms`: three readiness waits (starting the
listener, capturing the opening, recording the row), the shutdown wait and two
forced-exit allowances of the machine entry of `config/hono-server.json`. It is
110000 ms with the committed waits, and a ceiling the owner never waits for when
measuring goes well.

## Run the owner

The owner for the plan job is `services/gardener/src/run-gardener-plan.ts`. Install
the package first (`bun install --frozen-lockfile --cwd services/gardener`), then
run it from the checkout root, where it reads the committed config:

```text
bun run services/gardener/src/run-gardener-plan.ts
```

It reads `GITHUB_EVENT_NAME`; for a manual dispatch only, the event file named by
`GITHUB_EVENT_PATH`, once and within `max_event_bytes`; `GITHUB_SHA`, which is
required; and `GITHUB_RUN_ID` and `GITHUB_RUN_ATTEMPT`, which a local run may
leave out (they read as `local` and 1). To measure the plan it also reads
`IDHAZH_MACHINE_APIS_READY` and `RUN_ID`, and `GITHUB_ACTIONS` to know whether to
say the runtime was not prepared. Anything wrong with these is `INPUT`, refused
before a child is started.

The plan job checks out `config` and the packages the service imports, and no
`backend/`. It installs them from their locks, prepares the machine APIs as a
step that may fail, and runs the owner under `bash` with `RUN_ID` set to the control
run id its identity step minted, appending stdout to its step outputs. A step
that fails to prepare the machine APIs leaves the plan unmeasured, and the plan is
the same plan.

Table F - What a run leaves

| Id | Where | What |
| --- | --- | --- |
| F1 | stdout | The four step-output lines `any_active_task`, `shard_count`, `matrix` and `history_allowed`, and nothing else, because the workflow appends stdout to its step outputs. They match `gardener_shards.py` byte for byte. |
| F2 | stderr | The child's lifecycle events as JSON lines. When the run did not plan, one last line after them: the refusal code, and for `CONFIG_REFUSED` the code, the file and the rule (`CONFIG_REFUSED config/gardener/seen.json invalid_union@kind`); `CANCELLED` when the runner told it to stop, the code of a failure with a name, or a crash line, `GARDENER_TASK_FAILED`, the type of what was thrown and the file and line in this repository where it was raised, never its message. A validation error carries no frame, so it has no place. |
| F3 | exit status | 0 when it planned; 2 when the run was refused, cancelled or failed with a code; 1 when the code itself crashed. |
| F4 | `backend/var/gardener/plan/` | `hono-server-gardener.json`, the owner's record of the start, the stop and the child's exit status, and the mirrored lifecycle log `hono-server_gardener_<yyyy_mm_dd>_<run>_<attempt>.log`. Neither is committed. A measured plan also leaves the machine listener's own record and log beside them, `machine-state/` and the [bundle](#measure-the-plan) in `control/`. |

## What the child logs

The plan route writes no Gardener task event. When a request is refused, the
child writes one code-only line on stderr, `GARDENER_REFUSED_<code>`, and the
owner turns it into one lifecycle event of the shared server type. The file and
rule of a refused config are in the reply, which the owner prints, and not in
that line. A failure to cancel a half-sent body is `GARDENER_BODY_CLEANUP_FAILED`.
Measuring writes three more closed codes, each at severity warning because it never
changes the reply: `GARDENER_CONTROL_MEASURE_FAILED`,
`GARDENER_CONTROL_FINGERPRINT_FAILED` and `GARDENER_CONTROL_RETAIN_FAILED`
([what fails](#measure-the-plan)).
The owner relays a
`gardener_*` task event from the closed table in
[`declare-gardener-event-types.ts`](../../packages/common-contracts/src/declare-gardener-event-types.ts)
only when its source, its data and its trace are valid, and refuses any other
line as `CHILD_DIAGNOSTIC_INVALID`. The shared hosting
[diagnostics](serve-pipeline-apis.md#diagnostics-and-current-task-evidence) own
the lifecycle events.

A measured plan also writes the machine listener's own lifecycle lines to the
child's stderr, and none of them is a Gardener line, so the owner logs each as
`CHILD_DIAGNOSTIC_INVALID`. A reason the recorder writes in free text, such as the
reason a fingerprint failed, is among them, and reaches the owner's log only as that
warning and never as text. The listener's own record and log,
`hono-server-machine.json` and its log, sit beside the Gardener's in the
[private folder](#run-the-owner) and keep every one of those lines.

## Bounds

`config/gardener-service.json` holds every bound, with a version stamp, and a
file that breaks the schema fails the start before any bound is used.

Table G - Service bounds

| Id | Field | Committed value | Meaning |
| --- | --- | --- | --- |
| G1 | `max_request_bytes` | 4096 | The largest command body the child reads. A plan command is 79 bytes. |
| G2 | `max_response_bytes` | 32768 | The largest reply, readiness line or schema document either side reads. The largest today is the plan role's schema at 7278 bytes, so the bound leaves about four and a half times that; the plan reply for the 44 committed tasks is 3020. |
| G3 | `body_timeout_ms` | 5000 | How long the child waits for a body to arrive. |
| G4 | `plan_timeout_ms` | 30000 | How long the owner waits for the plan reply, which reads 45 small files. |
| G5 | `max_event_bytes` | 1048576 | The largest runner event file the owner reads, 1 MiB: the bound the Publisher gives its own control files. |
| G6 | measurement tail | 110000 | Not a field: three readiness waits, the shutdown wait and two forced-exit allowances of the machine entry of `config/hono-server.json` (3 x 30000 + 10000 + 2 x 5000), added to `G4` for a measured plan. |

The Gardener's own address and the startup, shutdown and forced-exit waits are not
here: they come from the Gardener entry of `config/hono-server.json`
([port 8800](serve-pipeline-apis.md#listener-authority)).

## Design rationale

A route is not served to a role that does not list it, instead of being served and
refused by the lease. The lease only proves a caller started the process; it does
not say which job the process is for. Leaving the route unmounted means no
request, and no bug in a route's own checks, can reach another job's work.

The plan route has no event of its own. A request-level event would be a new
member of the closed table in the shared contracts, which every Gardener route
would then share, so it is left to the row that needs one. A refusal that the
program ends on is printed command output and not an event, so a refused config
carries what it needs on the reply: one optional `declaration`, present exactly when
the code is `CONFIG_REFUSED`, which the owner's last line prints. The reply is
written and read by one job at one commit, so the body changed in one pull request
and no older reader exists.

An event would have split one fact across two channels joined by a trace id, with
nothing to stop a route refusing without emitting, and a line that failed its
schema would degrade to a code-only `CHILD_DIAGNOSTIC_INVALID` warning, so the
diagnostic could vanish exactly when it was wrong where a bad reply fails the run.
Reading the files again in the owner would run the plan twice, and a side file is a
second channel with a path contract of its own.

What the reply gives up is a body made only of words this contract wrote. The
contract's own sentence could not be the rule: the `reads` rule quotes a committed
folder, and a built-in check can quote the value it refused. So the rule is the
validator's issue code and the contract's keys, which the contracts' own tests
already pin for every rule they wrote, and the file is a path the layout or a
checked task name makes. A rule a reader checks by hand has no issue code, so it is
one word of a closed list, one word for a rule, in place of the sentence it used to
carry. Two keys that break the same rule share its word: the word says what is
wrong, and the declaration is short enough to read for the key. The next refusal that
carries a payload of its own, a named check for `CHECK_REFUSED`, is the point to
make the reply a union on `code`.

The route measures its own plan, in process; neither a wrapper process nor the owner
does. A wrapper process would keep the plan job's split between a
measured path and a plain one, where in the route the plan runs once and a failed
measurement is a closed warning. Measuring in the owner, as the model-guardrails
runner does, could not serve a route whose measured step must join its own commit
(the publish route), so the repository would keep two ways to measure. Profiling the
route's own process would keep the CPU and RAM cells, but it is a fourth copy of the
profile-based glue that Council, the planner and the Publisher already carry, and no
reader of those cells for the plan is named. What the route gives up is those two
cells and a quiet log: the machine listener's lifecycle lines are warnings in the
owner's log, as above.

## See also

- [Gardener architecture](../architecture/publishing/idhazh-gardener.md) - how a wake plans, runs and lands its work.
- [API routing](api-routing.md#current-gardener-family) - the route convention and the routes that exist now.
- [Serve pipeline APIs](serve-pipeline-apis.md) - listeners, readiness, shutdown and server evidence.
- [Gardener config](../concepts/config/idhazh-gardener.md) - what each declaration knob means.
