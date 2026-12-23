# Gardener API

**Last Updated**: 2026-12-23

How does a workflow job ask the Gardener to do one piece of its work, and which of its routes exist today?

`services/gardener` owns the service. It follows the shape of the
[digest Publisher](api-routing.md#current-digest-publisher-family): a job runs one
small owner program, the owner starts one child HTTP server on a loopback port
over a private startup pipe, the owner sends that child one command with a
secret header, reads the reply and stops the child. Nothing about it is a
long-running service, and the published site never calls it. The
[listener reference](serve-pipeline-apis.md) owns process lifetime, readiness and
evidence; this page owns what the Gardener adds to them.

Five routes are implemented. The plan job runs the planning route through its
owner, which also times it and keeps evidence of its run
([measure the plan](#measure-the-plan)). The shard route and its owner are built and
tested, and no job calls them yet: the `run-tasks` job still runs Python
([run a shard](#run-a-shard)). On a prepared runner the shard route also times its own
tasks ([measure a shard](#measure-a-shard)). The publish job runs the append route through its owner,
which puts the control evidence of a wake on `main` and times its own checking
([publish the control evidence](#publish-the-control-evidence)). The `history` job runs
the other two, each through its own owner: the history check answers whether the corpus
squash is due ([check whether the squash is due](#check-whether-the-squash-is-due)), and
on a due day the history rewrite squashes the old history of `main` and force-pushes it
under a lease ([rewrite the history](#rewrite-the-history),
[what a wake does](../architecture/publishing/idhazh-gardener.md#a-wake-in-order)).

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
| A2 | `run-tasks` | `POST /api/2026-12-21/run-gardener-shard` | Served; no job calls it yet. |
| A3 | `publish-fingerprints` | `POST /api/2026-12-21/publish-gardener-fingerprints` | Served. |
| A4 | `history-check` | `GET /api/2026-12-21/get-corpus-squash-due` | Served. |
| A5 | `history-rewrite` | `POST /api/2026-12-21/rewrite-corpus-history` | Served. |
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
| B7 | is a GET command that sends a body, a `Content-Length` other than 0 or a `Transfer-Encoding` | 422 | Instead of B5 and B6: no body of a GET is read, so it is never refused 413, and the command stays unused. |

Each of these carries the refusal code `INPUT`. A body that was read whole is the
command, whatever it says: a body the route then finds invalid is refused as
`INPUT` and the child will not take another. Every reply the child writes is sent with
`Cache-Control: no-store` and carries the trace of the request, as a child of the
owner's.

A route that can work longer than the listener's idle timeout, `idle_timeout_seconds`
in the [listener config](serve-pipeline-apis.md#listener-authority), says so by
declaring itself `longRunning`. A process served such a route lets that route's
request opt out of the timeout, as the digest Publisher's long routes do, and the
route asks for it by calling `holdOpen` once,
just before the work that will go quiet for longer than the timeout. A route that did
not declare itself long running is given a `holdOpen` that raises, so a route cannot
hold a connection open by accident, and a process served no such route keeps the
timeout for every request. A request turned away before a command is taken never
reaches a route, so none can opt itself out. Every command route is long running
today. The plan route and the history check ask only when they are measured, because
an unmeasured one is answered within its own timeout.

## Refusals

A refusal is `{version, status: "refused", code}`, and its schema is a union on
`code`. Three codes name one thing more, each its own, and no other code may.
`UNCONFIRMED` names the commit it was landing (`candidate_commit`). `CONFIG_REFUSED`
names the committed file that broke and the one rule it broke
(`declaration: {file, rule}`), and every one does, so no route can refuse a config
without saying which. `CHECK_REFUSED` names the check that refused the control
evidence of a runner and the runner it was (`check: {id, job}`). A key that the code
does not carry makes the refusal invalid, as an unrecognized key.

Table C - Refusal codes

| Id | Code | Status | Meaning |
| --- | --- | --- | --- |
| C1 | `INPUT` | 422 | The command, or the request that carried it, is not acceptable. |
| C2 | `CONFIG_REFUSED` | 422 | A committed config or declaration is missing, unreadable or breaks its contract. Names the file and the rule, as `declaration`. |
| C3 | `CHECK_REFUSED` | 422 | A check refused the control evidence a job handed in. Names the check and the runner, as `check`. Not a shard's: a check that refuses a shard is part of its reply (`stopped_because: check-refused`, with the check), because a shard that ran tasks owes its summary how each one ended. |
| C4 | `LISTING_FAILED` | 502 | Not a shard's either: a listing that fails is a reply (`stopped_because: listing-failed`) that names the exception's type and place, which a refusal cannot carry. No route returns it now. |
| C5 | `DELIVERY` | 502 | A commit could not be delivered. No route returns it now: the landing of a shard and the landing of the append both end as replies. |
| C6 | `CANCELLED` | 503 | The owner left before the work finished. |
| C7 | `UNCONFIRMED` | 500 | A push could not be confirmed either way. |

A 500 that carries no refusal code is not an answer of the Gardener's: something inside
the child threw. The owner ends as `GARDENER_TASK_FAILED Error` with exit 1. The child's
own error type and place stay in the child.

The plan and history check routes return C1 and C2 only, the shard route C1, C2 and C6,
the publish route C1, C2, C3 and C6, and the history rewrite C1, C2, C6 and C7; the
endings of a delivery are replies and not refusals, so C4 and C5 belong to routes still
to come. A refusal quotes no text the
process read: the file is a path this repository's layout, the config's own checked task
name or the checked dataset root makes, and the rule is a word or an id from a closed
set, so a word of a committed file never reaches a reply or a log.

### What a refused config names

`file` is the committed file, from the repository root with POSIX separators:
`config/gardener/config/idhazh_gardener.json`, `config/gardener/<task>.json` for a
task the config names, another config file a Gardener step reads, such as
`config/data-delivery.json`, or the corpus checkpoint,
`corpus/<slug>/corpus-squash.meta.json`. The task name has already passed the config's
slug rule, and the checkpoint's folder the pattern the harvester's contract holds
`dataset_root` to, so no text of a file makes the path. The schema refuses any other
file, and a `file` that is absolute, climbs with `..` or holds a backslash.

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
  `ledger-registry-breaks-contract`, `ledger-not-raw-and-compact`,
  `shard-budget-past-owner-timeout`, `dataset-root-not-a-corpus-folder`,
  `through-a-link`, `last-run-missing` and `last-run-not-a-day`. A reader
  that checks a rule by hand, where no contract names it, has one word for the rule,
  and two keys that break the same rule share its word. The list is
  `HAND_WRITTEN_RULES` in `declare-gardener-refusals.ts`, and a word is added there
  and to the table in the Gardener config page.

For example `too_small@window.value`, `custom@monthly_keep_days`,
`invalid_key@series.*` and `not-a-whole-day-count`. Only the first fault of a file is
named, and the rules it can name are listed in
[Gardener config](../concepts/config/idhazh-gardener.md#what-the-loader-refuses).

### What a refused check names

`id` is one word of the closed list `CHECK_REFUSED_IDS` in `declare-control-checks.ts`,
each the Python verifier's sentence with the sentence removed. `job` is the runner whose
evidence it was, `plan`, `history` or `publish-fingerprints`, and null when the check is
not about one runner's evidence. No text of a file, a receipt or git is in either. These
are the checks of control evidence, a refusal of the publish route; the checks that
refuse a shard are another list, in a shard's reply ([Table F](#run-a-shard)).

- `not-on-revision`: the checkout is not at the commit the workflow ran on. It names no runner.
- `attempt-outside-run`: a runner is named with an attempt its run cannot have made.
- `layout-mixed`: one artifact is downloaded in two layouts, or mixed with another's.
- `evidence-absent`: a runner was named as having uploaded evidence and none is in the download.
- `receipt-invalid`: a receipt is invalid, names another writer or does not name exactly one file.
- `outside-admitted-day`: a receipt names a file outside the raw day of its ledger.
- `bytes-changed`: a file's bytes are not the ones its receipt hashed.
- `file-invalid`: a file is not the whole native file its identity makes.
- `host-link`: a task reading links to no opening this run verified, or an opening it does not link to.
- `duplicate-path`: two readings would land at one path.
- `local-bytes-differ`: a file to stage meets other bytes already staged at its path.
- `preparation-not-completed`: the job's own preparation did not complete.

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
- `writesAllowed`, which is `false` for the plan and history-check roles: the plan
  writes nothing to the repository or a remote, and the check nothing to the data root
  or a remote; the evidence of their own runs stays in folders that are never
  committed. It is `true` for the `run-tasks` role, which pushes the shard's record, the
  files its tasks changed and the evidence of measuring them to `main`, for the publish
  role, which lands the control evidence on `main` and nothing else, and for the
  history-rewrite role, which force-pushes `main` under a lease.
- `run_id`, for the `run-tasks` and publish roles: the wake's id, `<UTC day>-<workflow run
  id>`, which the plan job minted and every record of the wake names. For the publish
  role it is also the control run id its evidence is named by, and the day it names is
  the only day that role may write. It is not `run.run_id`, the numeric run the
  server's own evidence names.
- `control`, `{run_id}` or `null`: the control run id the job's work is measured under,
  or `null` when it is not measured ([Measure the plan](#measure-the-plan)). The `plan`
  and the two history roles have it.
- `history_root`, for the history roles: the data root, the checkout whose history is
  worked on, relative to the code root the process runs from
  ([the history check owner](#the-history-check-owner)).
- `force`, for the history-check role: the manual force input, which makes an active
  squash due today whatever the last run says.
- `measure`, for the `run-tasks` and publish roles: whether the shard's tasks
  ([Measure a shard](#measure-a-shard)) or the append
  ([Publish the control evidence](#publish-the-control-evidence)) are timed.
- `directory`, the private output folder, relative to the checkout with POSIX
  separators. An absolute path, a drive letter or a backslash is refused.
- `lease`, as above.

Paths and addresses enter here and nowhere else. The child also re-reads the
committed listener for the Gardener in `config/hono-server.json` and refuses a
startup whose address differs, so neither a request nor the environment can move
it. Every role has a startup.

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
crosses midnight keeps one day. The planning process is profiled while it plans
(`profile` of `runMachineTelemetry`, Linux only), so the reading carries the
machine's CPU and memory and the process's own.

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
| E2 | The machine packages cannot load | Plans unmeasured, with `GARDENER_MEASURE_FAILED`; no bundle. |
| E3 | The machine listener cannot start | The planning runs unmeasured, with `GARDENER_MEASURE_FAILED`. |
| E4 | The opening fingerprint is switched off in config | The task reading is kept alone, unlinked; nothing is said. |
| E5 | The opening fingerprint fails | The task reading is kept alone, unlinked, with `GARDENER_FINGERPRINT_FAILED`. |
| E6 | The reading cannot be recorded | The plan's answer stands, with `GARDENER_MEASURE_FAILED`. The opening, when it was taken, is kept alone in the bundle. |
| E7 | A file cannot be kept in the bundle | The answer stands, with `GARDENER_RETAIN_FAILED`; files kept before it stay, each verified. |
| E8 | The owner stops waiting | The reading is filed `cancelled`, as far as it can be. |
| E9 | The process cannot be profiled | The reading is kept without CPU or memory cells, with `GARDENER_PROFILE_FAILED`. |

A measured plan also starts, waits for and stops the machine listener, so the owner
adds a measurement tail to `plan_timeout_ms`: three readiness waits (starting the
listener, capturing the opening, recording the row), the shutdown wait and two
forced-exit allowances of the machine entry of `config/hono-server.json`. It is
110000 ms with the committed waits, and a ceiling the owner never waits for when
measuring goes well.

## Run a shard

`POST run-gardener-shard` runs one planned shard of the wake's tasks and lands what
it did. It takes `{shard, dispatch: {event, telemetry_proof, force}}`, both closed:
a task name, a path, a URL, a run id or a `dry_run` is a key the body does not have.
The route recomputes the plan from the committed declarations under the same
dispatch and takes `shards[shard]`, so text in a workflow matrix never chooses the
code that runs. Only the `run-tasks` role is served it.

The route works in this order, and stops at the first step that fails:

1. It judges the command before it reads any declaration: a body the contract does
   not declare, a dispatch the plan refuses or a shard the plan does not have is
   `INPUT`.
2. It reads everything the shard needs before the first task can delete anything:
   the declarations, the ledger registry and the Gardener ledger's door, and the
   retry policy and committer identity. A file that is missing or breaks its contract
   is `CONFIG_REFUSED`, naming the file and the rule. A shard of more than
   `MAX_SHARD_TASKS` (64) tasks is refused the same way as `too_small@shards`, because
   a reply could not describe it, and so is a config whose `max_shard_minutes` is not
   below the owner's `shard_timeout_ms`, as `shard-budget-past-owner-timeout`
   ([the order of the bounds](#bounds)).
3. It holds its connection open (`holdOpen`, [as a long-running route does](#the-lease-and-what-a-request-must-pass)):
   a shard runs for minutes, which a listener's 30 second idle timeout would cut off.
4. It checks `HEAD` is the startup's `revision`, lists the commit's files for its
   tasks (the committed folders, the periods each task reads, and the sizes of what a
   partial clone did not download, against `max_downloaded_mb`) and runs the tasks one
   after another, each from a task table built for this run, under the config's
   `max_shard_minutes`: each task is told how much of it is left, counted from when
   the tasks start. The shared runner library files the shard's one record and checks
   that every path a task touched is one it owns.
5. It lands the commit: the library fetches `main`, compares every path with the tip,
   pushes whole objects, confirms by observing the tip and retries a proven rejection
   inside `attempts`. Once a landing has begun it is never interrupted.

Every ending after step 2 is a reply with `status: "ran"`, never a refusal, because a
shard that ran tasks owes its summary how each one ended, and a listing that failed
owes its exception's type and place, which a refusal cannot carry. A refusal is only
`INPUT`, `CONFIG_REFUSED` or `CANCELLED`, which is also what the route says when the
owner left before a landing began.

The reply is `{version, status, shard, tasks, landing, stopped_because, push_try,
push_tries, commit, record, stale_paths, stale_count, downloaded_bytes, over_budget,
max_downloaded_mb, check, error, where, finished}`. Exactly one of `landing` (how the
commit came to rest on `main`: `landed`, `already-on-main`, `stale`, `lost` or
`refused`) and `stopped_because` (`listing-failed`, `check-refused` or `crashed`) is
set. `commit` is set exactly when the shard landed or `main` already held its changes.
`stale_paths` names at most the first 20 paths `main` changed and `stale_count`
counts them all. `check` is set exactly when a check refused the shard ([Table F](#run-a-shard)),
and `error` and `where` only for a listing that failed or a crash, as the exception's
type and the file and line in this repository, never its message. `finished` holds one
summary for each task that ran: its closed words and counts, never a list or a
sentence, so a reply cannot hold text a file said. A shard that was stopped before its
tasks ran, because a check refused it or its files could not be listed, has no
finished task; one that landed ran every one.

Table F - The checks that refuse a shard, as closed words

| Id | `check.id` | Raised when | Names |
| --- | --- | --- | --- |
| F1 | `task-not-served` | A declaration no shipped task serves as declared, or a history task, which only its own job runs. | The task. |
| F2 | `path-not-owned` | A task touched a path outside the folders its declaration owns. | The task and the path. |
| F3 | `path-malformed` | A task touched a path that is not a clean repository-relative path. | The task and the path. |
| F4 | `append-outside-day` | A report a task filed is not a fresh raw file of a ledger it appends to, under the wake's day. | The task and the path. |
| F5 | `record-not-filed` | The shard's own record was not filed: the family it writes into takes no new rows. | Nothing. |
| F6 | `record-misplaced` | The record is somewhere other than the Gardener ledger's raw day folder. | The path. |
| F7 | `not-on-revision` | `HEAD` is not the commit the owner read from the runner. Checked before any task runs. | Nothing. |
| F8 | `deletion-unlisted` | A task deleted a file the commit's listing never held. | The path. |
| F9 | `path-outside-claims` | A write or a deletion lies outside what the declarations claim. | The path. |
| F10 | `operation-is-folder` | A write or a deletion names a folder. | The path. |
| F11 | `landing-integrity` | The delivery refused the landing as unsafe, such as a second record at one path with other bytes. | The first path, or nothing. |

Every task of a shard that a check refused after it ran is still in `finished`, and
nothing of it lands: the record is filed on disk, and the next wake does the work
again.

Table G - What the shard owner exits with, the worst of the landing and the tasks

| Id | The shard ended as | Exit | Last line |
| --- | --- | --- | --- |
| G1 | A refusal, `SHARD_TIMED_OUT`, or a coded failure with no reply (the child exited, or its reply was invalid). | 2 | The refusal code, `CONFIG_REFUSED <file> <rule>`, or the failure's code. |
| G2 | `stopped_because: check-refused`. | 2 | `CHECK_REFUSED <id> <task or -> <path or ->`. |
| G3 | `landing: refused`: every push failed and `main` did not move. | 3 | None. |
| G4 | `listing-failed` or `crashed`, a `failed` task, a download over `max_downloaded_mb`, or an unexpected throw with no reply. | 1 | `LISTING_FAILED <Type> at <place>`, or `GARDENER_TASK_FAILED <Type> at <place>`; none for a failed task or an overrun, which the summary says. |
| G5 | `landed`, `already-on-main`, `stale` or `lost`, no failed task, within budget. | 0 | None. |

A `stale` or `lost` shard lands nothing and exits 0: `main` moved on, and the next
wake does the work again. It is a warning and not a failure.

### Measure a shard

When the shard startup says `measure` ([Run the owner](#run-the-owner)), the route times
its own tasks and lands what that leaves with the shard's commit, as the Python shard job
does. One machine listener serves the whole shard. When `observability.host_fingerprint`
is on, it takes one opening fingerprint of the runner: pipeline `gardener`, task and job
`run-tasks`, producer `telemetry.silicon`. The capture waits at most the readiness wait of
the machine listener, so a probe that hangs cannot hold the shard. Each task then gets one
[reading](task-performance-api.md#time-a-task): pipeline `gardener`, the task's name,
producer `host-probes`, no job, linked to the opening or to none when there is none, and
filed under the UTC day of the wake's `run_id`. It says `error` for a task that stopped
`failed`, `cancelled` for one that stopped `deferred`, and `success` otherwise; CPU and
memory cells are read on Linux only.

After the tasks, unless a check refused the shard, each file is copied to `state/` of the
checkout, read back there through the check a verifier applies
([Table D](#measure-the-plan)) and added to the shard's one commit as an immutable file.
These files may go only into `state/raw/host-fingerprint/<YYYY>/<MM>/<DD>/` and
`state/raw/task-performance/<YYYY>/<MM>/<DD>/`. One outside them, or at a path the shard
also writes or deletes, refuses the commit as `landing-integrity`. The copies are removed
from the checkout when the delivery has ended. A shard that a check refused, that crashed
or that was stopped lands nothing, evidence included.

Measuring never changes the shard. In every case below each task runs once, the reply and
the exit status are the unmeasured ones, and the owner waits no longer for them
([the order of the bounds](#bounds)).

- A runtime that is not prepared runs the tasks untimed, with no evidence. On an Actions
  runner the owner says so on stderr.
- Machine packages that cannot load, or a listener that cannot start, run the tasks
  untimed, with `GARDENER_MEASURE_FAILED` and no evidence.
- A listener that stops during the shard leaves the running task and the ones after it
  untimed, with `GARDENER_MEASURE_FAILED`; every task still runs once, and the readings
  taken before it still land.
- With the opening fingerprint switched off in config, the readings land unlinked and
  nothing is said. When it fails or outlasts its wait, they land unlinked with
  `GARDENER_FINGERPRINT_FAILED`.
- A reading that cannot be recorded leaves its task's own ending as it was, with
  `GARDENER_MEASURE_FAILED`, and the other readings land.
- A task's process that cannot be profiled gives a reading without CPU or memory cells,
  with `GARDENER_PROFILE_FAILED`.
- A file that cannot be kept in `state/`, or a placed copy that cannot be removed, says
  `GARDENER_RETAIN_FAILED`. A file that cannot be kept is left out, and an opening that
  cannot be kept leaves every reading out, because each links to it.

## Run the owner

The owner for the shard job is `services/gardener/src/run-gardener-shard.ts`. It reads
`SHARD`, a whole number; `RUN_ID`, the wake's id, which must be a real day followed by
this run's own `GITHUB_RUN_ID`; `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT` (1 when absent),
`GITHUB_SHA`, a commit, and `GITHUB_JOB`, which must be `run-tasks`; for a manual
dispatch the event file within `max_event_bytes`; and `GITHUB_ACTIONS` and
`GITHUB_STEP_SUMMARY`, which only the owner reads. Anything wrong with these is
`INPUT`, refused before a child is started. `IDHAZH_MACHINE_APIS_READY` set to `true`
asks for the shard to be [measured](#measure-a-shard); when it is not, an Actions runner
is told on stderr with `::warning title=Task Performance::Machine API runtime was not
prepared`, as the plan owner tells it. The owner reads the clock once, for the
wake's day, starts one child for the `run-tasks` role, sends it one command and
waits at most `shard_timeout_ms` for the reply. A child that has not answered by then
is closed and the run ends with `SHARD_TIMED_OUT` and exit 2.

Table H - What a shard run leaves

| Id | Where | What |
| --- | --- | --- |
| H1 | stdout | Nothing. |
| H2 | stderr | The child's events as JSON lines, each task's lines folded into one `::group::` with an `::error` after it when the task failed; then the shard's last event, `gardener_shard_published`, with a `::warning` after it when the shard was stale or lost; then, for a shard that stopped short, the closing line of [Table G](#run-a-shard). The commands are written only on an Actions runner. |
| H3 | `GITHUB_STEP_SUMMARY` | The job's summary page, appended: what the exit code means, where the record went or why nothing landed, what the tasks downloaded, one row for each task and what its words mean. It holds only closed words, counts, member ids, paths the Gardener named and sentences from tables in code, each escaped for Markdown. A write that fails prints one closed line and never changes the exit status. |
| H4 | exit status | The worst code of [Table G](#run-a-shard). |
| H5 | `backend/var/gardener/run-tasks/` | The owner's record of the start, the stop and the child's exit status, and the mirrored lifecycle log; for a measured shard also the machine listener's `machine-state/`. None is committed. |

A child the owner never heard back from leaves no event and no summary page: the last
line and the exit status of G1 or G4 are all it can say truthfully, because the
event's `push_tries` and `max_downloaded_mb` are the Gardener config's values, which
only the route reads.

## Run the plan owner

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

Table I - What a plan run leaves

| Id | Where | What |
| --- | --- | --- |
| I1 | stdout | The four step-output lines `any_active_task`, `shard_count`, `matrix` and `history_allowed`, and nothing else, because the workflow appends stdout to its step outputs. They match `gardener_shards.py` byte for byte. |
| I2 | stderr | The child's lifecycle events as JSON lines. When the run did not plan, one last line after them: the refusal code, and for `CONFIG_REFUSED` the code, the file and the rule (`CONFIG_REFUSED config/gardener/seen.json invalid_union@kind`); `CANCELLED` when the runner told it to stop, the code of a failure with a name, or a crash line, `GARDENER_TASK_FAILED`, the type of what was thrown and the file and line in this repository where it was raised, never its message. A validation error carries no frame, so it has no place. |
| I3 | exit status | 0 when it planned; 2 when the run was refused, cancelled or failed with a code; 1 when the code itself crashed. |
| I4 | `backend/var/gardener/plan/` | `hono-server-gardener.json`, the owner's record of the start, the stop and the child's exit status, and the mirrored lifecycle log `hono-server_gardener_<yyyy_mm_dd>_<run>_<attempt>.log`. Neither is committed. A measured plan also leaves the machine listener's own record and log beside them, `machine-state/` and the [bundle](#measure-the-plan) in `control/`. |

## Publish the control evidence

`POST publish-gardener-fingerprints` puts the control evidence of a wake on `main`. The
plan and history jobs each time their own work, keep the opening fingerprint of their
runner and what they timed, and upload both as an artifact. The append job downloads those
artifacts into `backend/var/gardener/publish/incoming/`, checks every file, and lands the
files that pass as one commit. If any file fails a check, none lands.

The command is `{plan_attempt, history_attempt}`: for each of the two jobs, the attempt of
this workflow run in which it uploaded its evidence, or `null` when it uploaded none. Both
keys are required, so a job left out is a refused command and not a job that uploaded
nothing. The command names no path and no artifact. Every name is made from the control run
id, the job and the attempt, so nothing a request says can pick a file.

The reply is the delivery's proof in its own words: `{version, status: "published", landing,
candidate, base, observed_tip, push_count, refusal_paths, evidence_files}`. `landing` is one
of the eight words of the [delivery](../architecture/publishing/committing.md#the-deadline-bounds-retries):
`landed`, `already-on-main`, `no-changes`, `stale`, `lost`, `integrity-refused`, `refused` and
`preparation-failure`. `evidence_files` lists the paths the route asked the delivery to land,
in the order it asked: each job's opening, then each reading it timed, then the append job's
own, at most seven. A reply that breaks the rule every landing proof obeys, such as a
`landed` with no candidate, is a defect and is not sent.

The route does these in order and stops at the first that refuses:

1. It reads `config/push-retry.json`, the committer in `config/data-delivery.json` and the
   ledger registry. One that is missing or breaks its contract is `CONFIG_REFUSED`, naming
   the file, before any evidence is read.
2. It checks that the checkout is at the commit the workflow ran on (`not-on-revision`).
3. For each job named, it checks that the attempt is one this run can have made
   (`attempt-outside-run`), finds the artifact whether it was downloaded in a folder of its
   name or, for a download of one, at the top (`layout-mixed`), and admits the opening and
   each reading it finds. A named job with none of its files is `evidence-absent`. A job that
   stopped before its second operation left one reading, and that is admitted. Each file
   must have a receipt that names its exact writer and one file (`receipt-invalid`), in the
   raw day of its ledger (`outside-admitted-day`), with the bytes the receipt hashed
   (`bytes-changed`), and be the whole native file its identity makes (`file-invalid`). Each
   reading must link to the opening this run verified (`host-link`).
4. It stages the admitted files under `backend/var/gardener/publish/stage/`, which it
   removes when the append ends, whichever way it ends.
5. It lands them.

A command the contract does not accept is `INPUT` and is judged before anything is read.

The landing is one commit by the committer in `config/data-delivery.json`, with the message
`gardener control evidence: <day>`, where the day is the one the control run id names and
never the clock. The route may write only the raw-day folders of the `host-fingerprint` and
`task-performance` ledgers for that day, and may delete nothing. Every file is an immutable
add: its path has to be free on `main` or hold these very bytes. A run of the append that is
repeated finds its files already on main (`already-on-main`) and pushes nothing, and a path
that holds other bytes refuses the whole append as unsafe (`integrity-refused`), names the
path, and leaves the other writer's bytes alone. The delivery fetches, builds the commit in
an index of its own and pushes, trying again on a newer tip until the deadline of
`config/push-retry.json` for the job, or its `default`. The checkout's own files and index
are never read or written, so a change staged in it stays staged.

When `measure` is true the route also records the append job's own evidence. It starts the
machine listener, takes the opening fingerprint of the runner (job and task
`publish-fingerprints`, as the Python appender filed it) and times the guarded work, which is
the check of the revision, the verification of every named file and the staging, as one
`workflow-task` reading, `prepare-control-append`. The push is not timed: a reading cannot
time its own push, and it does not say whether the append landed. The files the recorder keeps are
a bundle in `backend/var/gardener/publish/control/`, laid out as for the plan
([Table D](#measure-the-plan)), each read back through the same check a verifier applies. What the
bundle holds lands in the same commit as the files it sits beside, as the Python appender lands
it: the opening and its reading, the opening alone when the bundle holds no reading, or the
reading alone and unlinked when the runner took no opening. A reading that is there must link to
the opening beside it, or to none when there is no opening, and must be a completed one, or the
append is refused. The append's process is profiled as the plan's is. A refused append keeps its
reading, filed `error`, in the bundle, and lands nothing.

Measuring never changes what lands of the named evidence. In every case below the named
evidence is checked and landed once, and the reply and the exit status are the unmeasured ones.

Table J - What fails while measuring an append, and what the run does

| Id | What fails | What the run does |
| --- | --- | --- |
| J1 | The runtime is not prepared | Appends the named evidence untimed. On an Actions runner the owner says so on stderr; no bundle. |
| J2 | The machine packages cannot load, or the listener cannot start | Appends the named evidence untimed, with `GARDENER_MEASURE_FAILED`; nothing of its own lands; no bundle. |
| J3 | The opening fingerprint is switched off in config | The reading lands alone, unlinked; nothing is said. |
| J4 | The opening fingerprint fails | The reading lands alone, unlinked, with `GARDENER_FINGERPRINT_FAILED`. |
| J5 | The reading cannot be recorded after the opening was taken | The named evidence lands, with `GARDENER_MEASURE_FAILED`. The recorder reported the opening when it was taken, so the bundle keeps it and it lands alone, as the Python appender lands the opening it took in a step before the append. |
| J6 | A file cannot be kept in the bundle | The named evidence lands, with `GARDENER_RETAIN_FAILED`. Of its own, what the bundle then holds lands, so an opening kept without its reading lands alone, as in the Python appender. |
| J7 | The owner stops waiting | The reading is filed `cancelled`, as far as it can be. No push is started, and the reply is `CANCELLED`. |
| J8 | The process cannot be profiled | The reading lands without CPU or memory cells, with `GARDENER_PROFILE_FAILED`. |

### The append owner

The owner for the append job is `services/gardener/src/run-gardener-publish.ts`. Install the
package first (`bun install --frozen-lockfile --cwd services/gardener`), download the
artifacts into `backend/var/gardener/publish/incoming/`, then run it from the checkout root:

```text
bun run services/gardener/src/run-gardener-publish.ts
```

It reads `GITHUB_JOB`, which must be `publish-fingerprints`; `GITHUB_SHA`, the commit the
workflow ran on, and `GITHUB_RUN_ID`, a whole number, both required; `GITHUB_RUN_ATTEMPT`,
which is 1 when absent; and `RUN_ID`, the control run id, `<UTC day>-<GITHUB_RUN_ID>`. When
`RUN_ID` is empty the owner makes it as the workflow does, from the day it started and the run
id; when it is set it must be a real day followed by this run's own id. `PLAN_ATTEMPT` and
`HISTORY_ATTEMPT` are empty for a job that uploaded nothing, and otherwise a whole number
from 1 to this run's own attempt. `IDHAZH_MACHINE_APIS_READY` set to `true` asks for the
append to be timed, and `GITHUB_ACTIONS` set to `true` says the owner is on an Actions runner,
where a workflow command on stderr is read. Anything wrong with these is `INPUT`, refused before
a child is started, with no text of a variable in the message.

On an Actions runner the owner says on stderr, as a warning, which job gave it no evidence
(`::warning title=Task Performance::Gardener plan supplied no control evidence`), and when the
runtime was not prepared, `::warning title=Task Performance::Machine API runtime was not
prepared`. It reads the retry policy and the committer before it starts a child, so a broken
one is refused naming its file and no child is started.

Table K - How an append ends, as the owner reports it

| Id | Ending | Exit status | What the run leaves |
| --- | --- | --- | --- |
| K1 | `landed`, `already-on-main` or `no-changes` | 0 | The reply as one JSON line on stdout. The evidence is on `main`, or there was none to land. |
| K2 | `integrity-refused` | 2 | The reply, naming the paths. The delivery refused the files as unsafe, and nothing landed. |
| K3 | `stale`, `lost`, `refused` or `preparation-failure` | 1 | The reply. The evidence did not reach `main`, so the job can run again. |
| K4 | A refusal: `INPUT`, `CONFIG_REFUSED`, `CHECK_REFUSED` or `CANCELLED` | 2 | Nothing on stdout. The last line on stderr is the refusal: `CHECK_REFUSED <job> <check>` (the check alone when it names no job), `CONFIG_REFUSED <file> <rule>`, or the code. |
| K5 | A crash of the code itself | 1 | A `GARDENER_TASK_FAILED` line naming the type of what was thrown and the place, never its message. |

K1 to K3 are the exit codes of the Python appender, and K4 is its refusal. The owner also leaves
the owner's record and the mirrored lifecycle log of [Table I](#run-the-plan-owner) in
`backend/var/gardener/publish/`, and for a measured append the `control/` bundle and the
machine listener's `machine-state/`. None is committed.

The publish job checks out `config` and the packages the service imports, and no
`backend/`. It installs the publication runtime, installs the service from its lock as a
required step, prepares the machine APIs as a step that may fail, downloads the artifacts of
the jobs that uploaded evidence into `incoming/`, and runs the owner under `bash`, with
`RUN_ID`, `PLAN_ATTEMPT` and `HISTORY_ATTEMPT` set from the outputs of the jobs before it. A
step that fails to prepare the machine APIs leaves the append untimed, and the evidence the same.

## Check whether the squash is due

`GET get-corpus-squash-due` answers whether the history rewrite is due at this wake. It
has no body and no parameter: the data root and the manual force reach the child only
through its startup, from the owner's argument and environment. Only the
`history-check` role is served it.

The data root is the checkout whose history the job works on, apart from the code the
process runs from. The owner judges it before it starts a child, and the route judges it
again before it reads anything under it. It is a relative path with at most one leading
`../` and plain folder names, to a folder that is not a link and holds its own `.git`
folder (a `.git` file is refused), and that is not the code root, does not hold it and is
not inside it. Anything else is `INPUT`. The check then reads three files under the data
root, and runs no git:

- `config/gardener/corpus-squash.json`, for `every_days`, the `window` in days and
  `lifecycle_status`;
- `config/corpus-harvester/harvest-corpus.json`, for `dataset_root`, which places the
  checkpoint;
- `<dataset_root>/corpus-squash.meta.json`, for `last_run`, the day the squash last ran,
  or `null` when it never ran.

The squash is due when its declaration is `active` and the wake is forced, or it never
ran, or `every_days` or more have passed since `last_run`. A squash that is not `active`
is never due, forced or not. `today` is the UTC day the owner started, and `boundary` is
`window` days before it.

A file that is missing or breaks its contract is `CONFIG_REFUSED`, naming the file and
the rule, and there is no answer: a stamp that cannot be read must not read as due, which
would rewrite `main`, or as not due, which would only delay a squash. The reply is
`{version, status: "checked", due, keep_days, today, boundary, last_run,
lifecycle_status}`.

A measured check times this work as `check-history-eligibility`, as
[the plan is measured](#measure-the-plan) and with the failures of [Table E](#measure-the-plan):
the machine listener takes the runner's opening fingerprint, job and task `history`, and
the opening and the reading are kept in `backend/var/gardener/history/control/` under the
code root, never under the data root, whose tree the rewrite replaces. The rewrite links
its own reading to that opening, so one opening serves both. A check that is refused still
leaves its reading, filed `error`. A measured check holds its connection open
(`holdOpen`): the machine listener can take longer than the listener's idle timeout, and a
connection closed early makes the client send the command again, which the child refuses
as `INPUT`.

### The history check owner

The owner is `services/gardener/src/run-gardener-history-check.ts`. Install the package
first (`bun install --frozen-lockfile --cwd services/gardener`), then run it from the code
root, naming the data root:

```text
bun run services/gardener/src/run-gardener-history-check.ts --history-root <path>
```

It reads `GITHUB_SHA`, a commit, required; `GITHUB_RUN_ID` and `GITHUB_RUN_ATTEMPT`, which
a local run may leave out (they read as `local` and 1); `FORCE`, which is `true`, `false`
or empty, and anything else is refused rather than read as no; and, to measure,
`IDHAZH_MACHINE_APIS_READY` and `RUN_ID`, the control run id `<UTC day>-<GITHUB_RUN_ID>`,
with `GITHUB_ACTIONS` to know whether to say the runtime was not prepared. It asks for no
`GITHUB_JOB`, because it writes nothing, so a person can run it on a local checkout.
Anything wrong with these is `INPUT`, refused before a child is started.

It prints six lines to stdout and nothing else there, so a step can append them to its
outputs: `due`, `keep_days`, `today`, `boundary`, `last_run` (`never` when the squash never
ran) and `lifecycle_status`, byte for byte as `backend/utilities/corpus_squash_due.py`
prints them. It exits 0 when it answered. A run that did not answer ends stderr with one
line, as the [plan owner](#run-the-plan-owner) does, and exits 2 when it was refused,
cancelled or failed with a code, and 1 when a defect crashed the owner or the child.
It waits `history_check_timeout_ms` (`L9`) for the reply, plus
the measurement tail (`L7`) for a measured check, and ends as `CANCELLED` on that clock or
when the runner tells it to stop.

It leaves the owner's record and the mirrored lifecycle log of [Table I](#run-the-plan-owner)
in `backend/var/gardener/history/check/`, and for a measured check the machine listener's
`machine-state/` there and the bundle in `backend/var/gardener/history/control/`. None is
committed.

## Rewrite the history

`POST rewrite-corpus-history` squashes the history of the data root older than the
squash's `window` and force-pushes `main` with a lease, which is the one time anything in
this project rewrites a remote. Only the `history-rewrite` role is served it. The body is
`{}`: the data root, the day and the control run are the startup's, so no request can
choose them. It is long running, and holds its connection open before it starts.

The route judges the data root again, as [the check](#check-whether-the-squash-is-due)
does, and reads `config/gardener/corpus-squash.json` under it and no other declaration, so
a broken task elsewhere cannot stop a rewrite. It then runs the rewrite
(`rewrite-corpus-history.ts`) on the startup's `today`, recording that day in the corpus
checkpoint. It does not ask whether the squash is due: the check decides that. A
declaration that is not `active` refuses it before any git command, and a `dry_run`
declaration stops it before anything is written or pushed.

The reply is `{version, status: "ran", result}`. The ending is nested in `result`, so a
`refused` ending is never read as a refused request.

Table M - How a rewrite ends

| Id | `result.status` | Meaning and fields | Measured row |
| --- | --- | --- | --- |
| M1 | `rewritten` | The old history was squashed, the day recorded and the result pushed: `tip_before`, `tip`, `root`, `collapsed_commits`, `pushes`. | `success` |
| M2 | `recorded-without-rewrite` | Nothing was old enough, so only the day was recorded and pushed: `tip_before`, `tip`, `pushes`. | `success` |
| M3 | `dry-run` | A rehearsal: nothing written or pushed. `would_collapse`, a count or null. | `success` |
| M4 | `pushes-exhausted` | `main` moved before every one of the pushes, so nothing is stamped: `tip_read`, `tip_now`, `pushes`. | `error` |
| M5 | `refused` | A rule stopped it: `reason`, a closed word, with `commit` and `error_type` where they apply. | `error` |
| M6 | `git-failed` | A git command failed: `command`, its subcommand, and `exit_code`. | `error` |

A push that cannot be confirmed either way is a refusal and not an ending: `UNCONFIRMED`,
naming the commit it was pushing, so a person can look for it on `main` before running the
job again. A declaration, checkpoint or commit identity it cannot use is `CONFIG_REFUSED`,
naming the file and the rule; a data root it cannot use is `INPUT`; an owner that stops
waiting makes it `CANCELLED`, and no further pass or push starts. Git's own words are in
no reply and no log: they go to `git-diagnostics.log` in the server's private folder,
bounded by `max_diagnostic_bytes` (`L11`).

A measured rewrite is timed as `corpus-squash`, as
[the plan is measured](#measure-the-plan) and with the failures of
[Table E](#measure-the-plan), into the bundle the check keeps, in
`backend/var/gardener/history/control/`. Its reading links to the opening the check kept
there, and to none when there is none, so one opening serves both.

### The history rewrite owner

The owner is `services/gardener/src/run-gardener-history-rewrite.ts`. Install the package
first (`bun install --frozen-lockfile --cwd services/gardener`), then run it from the code
root, naming the data root:

```text
bun run services/gardener/src/run-gardener-history-rewrite.ts --history-root <path>
```

It runs only in the history job of the committed Gardener workflow on `main`. Table N is
what it asks of the runner before it starts a child. It reads `GITHUB_SHA`, a commit,
required, and `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT` and the variables that measure a run as
[the check owner](#the-history-check-owner) reads them. Anything wrong is `INPUT`.

Table N - What a rewrite asks of the runner

| Id | Variable | Must be |
| --- | --- | --- |
| N1 | `GITHUB_ACTIONS` | `true`. |
| N2 | `GITHUB_JOB` | `history`. |
| N3 | `GITHUB_EVENT_NAME` | `schedule` or `workflow_dispatch`. |
| N4 | `GITHUB_REF` | `refs/heads/main`. |
| N5 | `GITHUB_WORKFLOW_REF` | `<GITHUB_REPOSITORY>/.github/workflows/idhazh-gardener.yml@refs/heads/main`, where `GITHUB_REPOSITORY` is `owner/name`. |
| N6 | `TODAY` | The day the check printed as `today`: a UTC day at most one day either side of the owner's clock. |

It prints one line to stdout for a rewrite that ran, `history <status> key=value ...`, with
the fields of [Table M](#rewrite-the-history); a `dry-run` reads `would_collapse=none`, or
`boundary=`, `commits=` and `authored=` when it found a squash to make. Every value is a
closed word, a commit id, a count or a date, so the line holds no `::` that a step log
would read as a command.

Table O - How the rewrite owner ends

| Id | Ending | Last line | Exit |
| --- | --- | --- | --- |
| O1 | `rewritten`, `recorded-without-rewrite` or `dry-run` | The `history` line, on stdout. | 0 |
| O2 | `pushes-exhausted` or `git-failed` | The `history` line, on stdout. | 1 |
| O3 | `refused` | `history refused reason=<word> ...`, on stdout. | 2 |
| O4 | A push that could not be confirmed | `UNCONFIRMED <commit>`, on stderr. | 2 |
| O5 | `CONFIG_REFUSED`, `INPUT`, `CANCELLED` or another coded failure | The code, on stderr, as [the plan owner](#run-the-plan-owner) writes it. | 2 |
| O6 | A defect crashed the owner or the child | The crash line, `GARDENER_TASK_FAILED ...`, on stderr. | 1 |

It waits `history_rewrite_timeout_ms` (`L10`) for the reply, plus the measurement tail
(`L7`) for a measured rewrite, and ends as `CANCELLED` on that clock or when the runner
tells it to stop. The child then starts no further pass or push, but a push already under
way is not killed and may still land; the day is recorded in the commit it pushes, so
`main` never says more happened than did.

It leaves the owner's record and the mirrored lifecycle log of [Table I](#run-the-plan-owner)
and `git-diagnostics.log` in `backend/var/gardener/history/rewrite/`, and for a measured
rewrite the machine listener's `machine-state/` there and the bundle in
`backend/var/gardener/history/control/`. None is committed. The `history` job uploads the
bundle for the append job, and the diagnostics file, when git wrote one, for a person.

## What the child logs

The plan, history check, history rewrite and publish routes write no Gardener task event. The shard route writes the task events
of the shard it runs (`gardener_task_planned`, `gardener_window_chosen` and
`gardener_task_finished`, and the compaction's own) and, when the shard downloaded more
than `max_downloaded_mb`, one `gardener_shard_over_download_budget` naming its three
heaviest folders, all of which the owner relays as they
arrive; the shard's last event, `gardener_shard_published`, is the owner's, built once
from the reply. When a request is refused, the
child writes one code-only line on stderr, `GARDENER_REFUSED_<code>`, and the
owner turns it into one lifecycle event of the shared server type. The file and
rule of a refused config, and the check and runner of a refused check, are in the
reply, which the owner prints, and not in that line. A failure to cancel a half-sent
body is `GARDENER_BODY_CLEANUP_FAILED`.
Measuring writes four more closed codes, each at severity warning because it never
changes the reply: `GARDENER_MEASURE_FAILED`, `GARDENER_FINGERPRINT_FAILED`,
`GARDENER_PROFILE_FAILED` and `GARDENER_RETAIN_FAILED`
(what fails to measure [a plan](#measure-the-plan), [a shard](#measure-a-shard) and
[an append](#publish-the-control-evidence)).
The owner relays a
`gardener_*` task event from the closed table in
[`declare-gardener-event-types.ts`](../../packages/common-contracts/src/declare-gardener-event-types.ts)
only when its source, its data and its trace are valid. A measured plan, shard, history
check, history rewrite or append also writes what the machine listener reports: its
`host_fingerprint_*` and `host_probe_*` events and its own lifecycle events. The
owner relays those unchanged, admitted by their closed schemas alone because the
listener keeps a trace of its own for its lifetime
([`read-hosted-machine-event.ts`](../../services/host-probes/src/api/read-hosted-machine-event.ts)).
It refuses every other line as `CHILD_DIAGNOSTIC_INVALID`. The shared hosting
[diagnostics](serve-pipeline-apis.md#diagnostics-and-current-task-evidence) own
the lifecycle events.

A reason the recorder writes in free text, such as the reason a fingerprint failed,
is among the refused lines, so it reaches the owner's log only as that warning and
never as text. The listener's own record and log,
`hono-server-machine.json` and its log, sit beside the Gardener's in the role's
private folder and keep the listener's events.

## Bounds

`config/gardener-service.json` holds every bound, with a version stamp, and a
file that breaks the schema fails the start before any bound is used.

Table L - Service bounds

| Id | Field | Committed value | Meaning |
| --- | --- | --- | --- |
| L1 | `max_request_bytes` | 4096 | The largest command body the child reads. A plan command is 79 bytes; the most a shard command can take under its contract is 152, and a publish command is at most 44. |
| L2 | `max_response_bytes` | 524288 | The largest reply, readiness line or schema document either side reads. A shard's reply is bounded by its contract, not by what a wake holds: a task's summary takes at most 5693 bytes, so the reply of the 64 tasks the route allows takes at most 380967, measured from the contract's own caps by `test/measure-schema-bound.ts`. The bound leaves room for that, so a shard that landed is never lost for want of room to say so. The plan reply for the 44 committed tasks is 3020, and a publish reply with its seven files and twenty refused paths is about 2600. The largest schema document is the shard role's at 15217 bytes; the plan role's is 8883, the publish role's 8675, the history check role's 6747 and the history rewrite role's 11100. |
| L3 | `body_timeout_ms` | 5000 | How long the child waits for a body to arrive. |
| L4 | `plan_timeout_ms` | 30000 | How long the owner waits for the plan reply, which reads 45 small files. |
| L5 | `shard_timeout_ms` | 1080000 | How long the owner waits for a shard's reply: 18 minutes, an estimate under the job's 20-minute limit, so that a hung shard is reported by the owner as `SHARD_TIMED_OUT` and not killed by the runner. The key has a default of the same value, so a file that predates it still reads. |
| L6 | `max_event_bytes` | 1048576 | The largest runner event file the owner reads, 1 MiB: the bound the Publisher gives its own control files. |
| L7 | measurement tail | 110000 | Not a field: three readiness waits, the shutdown wait and two forced-exit allowances of the machine entry of `config/hono-server.json` (3 x 30000 + 10000 + 2 x 5000), added to `L4` for a measured plan. |
| L8 | append wait | 410000 | Not a field: how long the owner waits for the append reply. It is the retry deadline of `config/push-retry.json` for the job, its `default` of 300 seconds, because a landing may try again until then, plus `L7`. `L7` is added whether or not the append is timed, because it also covers the delivery's own wait to confirm a last push. |
| L9 | `history_check_timeout_ms` | 30000 | How long the owner waits for the history check's reply, which reads three small files; an estimate. A measured check adds `L7`. |
| L10 | `history_rewrite_timeout_ms` | 1200000 | How long the owner waits for a history rewrite before it stops the child: 20 minutes, an estimate under the history job's 30-minute limit. A measured rewrite adds `L7`. |
| L11 | `max_diagnostic_bytes` | 65536 | The most of git's own words one history rewrite keeps, in `git-diagnostics.log` in its server's private folder; past it the file ends with a `[truncated]` line. |

**The order of three bounds.** A shard's tasks are told `max_shard_minutes` (12
minutes in the Gardener config), counted from when they start. The owner waits
`shard_timeout_ms` (`L5`, 18 minutes) for the reply, counted from when it sent the
command. The job ends at `timeout-minutes` (20 minutes in the Gardener workflow).
Each must be below the next: a budget at or past the wait lets the owner stop a shard
that still has time, and a wait past the job's limit lets the runner kill the job
before the owner can say why. The route refuses the first pair before the first task
runs, as `shard-budget-past-owner-timeout`, and a test holds the committed numbers to
it. The second pair cannot be checked: the job's limit is in the workflow, which no
code or test reads, so keeping `shard_timeout_ms` below it is for review. The 6
minutes between 12 and 18 also have to hold the listing before the tasks, the landing
after them and, for a [measured shard](#measure-a-shard), its machine listener and its
files. A landing may take up to its push deadline of 5 minutes
(`deadline_seconds.default` in `config/push-retry.json`), so a shard whose listing is
slow and whose pushes all lose races can still be stopped by the owner. That margin is
an estimate, and the first measurement on `ubuntu-latest` replaces it. The owner waits
`L5` whether or not the shard is measured.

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
wrong, and the declaration is short enough to read for the key. The refusal became
a union on `code` when `CHECK_REFUSED` brought the third payload, a named check:
with one optional key for each, the schema needed a rule for every pairing of a key
and a code, and the union says each pairing once and refuses the rest as an
unrecognized key.

The route measures its own plan, in process; neither a wrapper process nor the owner
does. A wrapper process would keep the plan job's split between a
measured path and a plain one, where in the route the plan runs once and a failed
measurement is a closed warning. Measuring in the owner, as the model-guardrails
runner does, could not serve a route whose measured step must join its own commit
(the publish route), so the repository would keep two ways to measure. The process is
profiled by the shared recorder, so no route carries profile glue of its own. A history
rewrite hands its work to git processes, so its reading keeps the machine's cells and
leaves the process's own null. What the route gives up is a quiet log: the machine
listener's lifecycle lines are warnings in the owner's log, as above.

The shard route answers every ending after its config is read as a reply, not a
refusal. A refusal turns a command away before work could start, and a shard that
ran tasks owes its summary how each one ended, so a refusal per ending would drop
the tasks that ran and the listing's exception type and place, which a refusal body
cannot carry. What this gives up is a code with no caller, `LISTING_FAILED`, kept for
a route that refuses before it works; `CHECK_REFUSED`, the other code the shard route
leaves unused, is the append route's, which does refuse before it works.

The reply's size is the contract's, and the bound the service reads was raised to
fit it. Every string a reply can carry has a cap from the contract it comes from, and
the worst case under them is 5693 bytes a task, which `max_response_bytes` of 32768
could not hold for a shard of a few tasks. Tightening the caps instead would have
made a task with a long but legal member id crash a shard after it had landed, and a
shard that landed and then cannot say so is the one thing the reply must not do. The
bound only limits what the owner and child read, so raising it costs nothing at run
time. The route refuses a shard of more than 64 tasks before it runs, as a config that
deals too few shards, so the worst case stays finite and under the bound.

The owner builds the shard's last event once, from the reply, and a child that never
answered leaves none. The event carries the config's `attempts` and
`max_downloaded_mb`, which only the route reads, so an owner that heard nothing could
fill them only by reading the config itself, which may be the file that broke. Its
closing line and exit status are the failure's own. What this gives up is a summary
page for a child that died, which a person gets from the step's last line instead.

The append is a route of this service and not a program of its own, so the job's one
owned child holds the one command and the checks run in the process that lands. A
landing can wait minutes on a rejected push with nothing to send, longer than the
listener's idle timeout, so the route declares itself long running and asks the
listener to hold its connection once, before it starts, as the Publisher's long
routes do. The plan route is short and keeps the timeout. The route measures its own
append in process for the reason the plan does, and one more: its own opening and
reading must join the commit of the evidence it checked, which a wrapper that
measured from outside could not do.

A shard's evidence joins the shard's one commit, so one push lands the work and its
readings together and a shard that lands nothing leaves no reading behind. The route
drops a file it cannot verify, with a warning, where the Python shard job fails the
publish: a reading is about the run and is not the run's product, so it must never cost
the shard its work. The landing still refuses a path outside the two raw day folders, or
one the shard also writes or deletes, because a commit that did either would not be the
one the route built. The owner waits no longer for a measured shard: the job installs the
packages before the owner starts, so the few minutes left under the job's 20 cannot hold
the measurement tail (`L7`) as well, and the six minutes between `max_shard_minutes` and
`L5` hold the measuring instead. The opening capture is the one step of measuring that
nothing else would end, so it waits at most the listener's readiness wait.

Every file of an append is an immutable add with no baseline. A path carries the
control run id and the attempt of the job that made it, so no path can exist at the
commit the workflow ran on, and the Python appender, which read each path's entry
there, always found none; the route does not read it. The rule that matters is the
delivery's, on the latest `main`: a path is free or holds these very bytes. A repeated
append finds its files already landed, and a different blob at an identity refuses the
whole append instead of replacing it.

The append job's own evidence lands as its bundle holds it, as the Python appender lands
it, and the route refuses what the Python appender refuses: a reading that does not link to
the opening beside it, or is not a completed one. The Python appender took its opening in a
step before the append, so the opening survived a reading that could not be recorded. Here
the recorder takes both together and rejects the whole call when it cannot record the
reading, returning no file, so it tells the route of the opening the moment it is written
and verified (`onOpeningRecorded`), and the route keeps that opening alone in the bundle, for
the plan as for the append. The closed code on stderr still says the measurement did not
finish.

Two checks are stricter than the Python verifier's. A receipt stamped with an older
version is refused as `receipt-invalid`, where `PublicationReceipt.read` accepts any
valid date stamp: a receipt is written and read by one wake at one commit, so an older
stamp is a receipt from nowhere this wake ran. A missing or broken retry policy or
committer is a refused config naming its file, before any child starts, where the
Python appender let a missing identity surface inside the landing as a failed
preparation. A job that cannot land should say which file to fix without a fetch.

The data root is the history owner's argument and never part of a request. The due check
is a `GET` with no body, so no caller of the child can choose the folder the history roles
work in, and the path is a line of the workflow step that review reads. The owner judges
it so that a wrong path is refused before a child starts, and the child judges it again
so that the process that reads it has checked it itself. It must be apart from the code
root, because the rewrite replaces the tree it works in and nothing the process runs may
live there.

The rewrite answers an ending, not a refusal, even when nothing landed: a refusal carries
only what its code names, and an ending carries the tips, the push count and the rule that
stopped it, which a person needs. An ending in which the squash did not happen still
records an `error` row, so a wake that did not squash never reads as one that did. Git's
own words are kept in a private file and not printed, because git can quote what a remote
or a hook said and the step log is read more widely than the folder.

The rewrite's owner is the one owner with a job gate, because it is the one that can
replace `main`. The values it asks of the runner are named in the source and not
configured, so no config edit can widen where a force-push runs. It is a guard against
running it somewhere by accident and not a security boundary, since every value is the
runner's own. `TODAY` is checked against the owner's clock because it sets the cut, and a
wrong day would squash more history than the declaration asks for; one day either side
covers a job that crosses midnight.

## See also

- [Gardener architecture](../architecture/publishing/idhazh-gardener.md) - how a wake plans, runs and lands its work.
- [API routing](api-routing.md#current-gardener-family) - the route convention and the routes that exist now.
- [Serve pipeline APIs](serve-pipeline-apis.md) - listeners, readiness, shutdown and server evidence.
- [Gardener config](../concepts/config/idhazh-gardener.md) - what each declaration knob means.
