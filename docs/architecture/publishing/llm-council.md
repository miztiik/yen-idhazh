# The LLM-COUNCIL, and why judging has its own clock

**Last Updated**: 2027-01-02

The room a model verdict is taken in. `LLM-COUNCIL` is a workflow of its own -
[../../../.github/workflows/llm-council.yml](../../../.github/workflows/llm-council.yml) -
that runs at 22:00 UTC and offers each active plugin a bounded UTC date window
and resource budgets. Plugins choose their own dates, including declining.
This page says what the venue is and what it obliges; what
each judge decides is on the page that owns that judge.

**This page does not hold a verdict rule.** What the content-similarity judge reads,
keeps and decides is
[how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md),
and the grouping rule it serves is
[autotune-content-similarity.md](autotune-content-similarity.md). What the
model-guardrails judge reads, self-checks, and decides is
[../summarize/model-guardrails-canaries.md](../summarize/model-guardrails-canaries.md).

## It is a separate workflow because of the budget, not the schedule

At the same-event draw's cap of 150 pairs, judging both orders takes 300
model calls. Running a full nightly draw serially inside a single job risks
exhausting a worker window, so judging runs as its own sharded workflow.

**The draw is split across eight shards.** Splitting 150 pairs across eight
runners caps each shard's draw share at 19 pairs plus its share of known-answer
checks, trading runner starts for per-shard wall-clock headroom independently
of which judge preset is selected. Read current per-pair and per-shard timings
from `pair-verdicts` and `task-performance` ([../../reference/pipeline-cost.md](../../reference/pipeline-cost.md#what-a-work-shard-costs)).
The [inference timeout](how-the-content-similarity-judge-follows-its-thresholds.md#design-rationale)
is a separate per-request clock.

### Design rationale: planning and collection keep separate total deadlines

The repository-authored `config/llm_council_job_timeouts.json` sets
`planning_timeout_minutes` (45) and `collection_timeout_minutes` (30). Both
cover checkout and installation. One encoder and cluster startup, two permitted
draw requests of up to 15 minutes each
([one committed limit](../cluster-stories.md#one-draw-request-one-committed-limit))
and bounded cleanup can consume almost 37 minutes at their individual limits,
leaving about 8 minutes for setup and other preparation. Those are ceilings,
not observed runner timings; a cold run still has to fit the existing job
deadline.
Judging shards read their
[own deadline](#the-clock-a-unit-stops-on-and-the-upload-that-runs-either-way)
from `config/llm_council.json`; it is not the planning or collection budget.

The `job_bounds` prerequisite checks out the workflow revision, names the run,
and reads both bounds through the TypeScript Council caller. It validates both
positive integer literals before publishing either output. The Machine listener
records the time against the verified opening fingerprint from that runner;
collection checks the link before admitting either observation. Planning and
collection decode their respective output with `fromJSON` at job scope. Draw
uses the same caller to read the shard bound. Model-running selections resolve
one official CPU archive through the shared TypeScript runtime selection; its validated
release JSON reaches every model cell through job outputs. Model-free selections
perform no release lookup. See [the runner runtime](../../reference/ci-model-runtime.md).
No model or tenant runs in `job_bounds`.

Collection still runs after planning or judging fails or is cancelled, provided
the prerequisite succeeded. If budget validation fails, the run is red and
collection does not start with an absent deadline; no work was planned.
The prerequisite has no custom timeout and inherits the Actions 6-hour ceiling,
at which GitHub kills the job. This costs one additional runner startup and
checkout on the path before planning. The task recorder uses the same locked
runtime as the other runners.

The page stays whole because these settings govern the same workflow clock
described here.

## Three execution phases, and all three are the Council's own

The workflow prepares, judges and settles the names selected from
`config/llm_council.json`. Each phase files what its admitted judges return.
Explicit manual selections can also run a paused
judge as an isolated trial; [judge and date selection](llm-council-dates.md)
owns those rules. The judging job stays tenant-agnostic. A local Bun command
admits the downloaded receipt, exact inputs, and committed model pin before
the job restores any weights. The caller uses the validated
`config/council-worker-routing.json` to choose the compiled scoring service.
A missing or refused service does not fall back to another judge.

Every Council job installs the locked caller, its owned services and the
shared publication runtime before its first TypeScript command. Optional
machine setup uses those dependencies but does not supply them. CI repeats
the install on a fresh sparse runner and starts the real run-name command
and the other Council entrypoints without starting a model or a writer.

Table A - execution verbs

| Id | The verb | What it does | When |
| --- | --- | --- | --- |
| A1 | `plan-council-run.ts prepare` | Each selected judge prepares its own work and the council validates its declared files. | One local batch visits the whole selection before fanout. |
| A2 | Council shard caller | One worker runs one admitted unit under the venue's clock. | One job per ready matrix cell; `plan-council-run.ts verify-work` checks admission before model setup. |
| A3 | `collect-council-results.ts` | Each ready or no-work judge/date settles with its own preparation and verified returns. | The collecting job settles once and delivers one verified batch; failed or unknown preparation skips domain settlement. |

Scheduling is a separate `schedule(request=...)` member with no execution verb.
[Judge and date selection](llm-council-dates.md) owns the offered window and
the plugin's answer. Every phase checks the run and checked-out revision
against its selection and the current attempt.

The draw observes each selected model source once; a failed observation
refuses that tenant's preparation, not the other tenants. A model-free cell
needs no observation or runtime. The judging task uses the
[shared serving owner](../../reference/ci-model-runtime.md) to verify the
admitted weights, start the model, offer a leased client and confirm shutdown.
The owner's closing counters supply the serving receipt tied to the shard
opening. Unavailable counters do not retry or replace work. The prepared
worker is a separate, supervised loopback
process; its caller records the actual worker's PID and start ticks through
the inherited Machine API. The caller checks the preparation again before
exporting the same shard bundle for the existing collector. A verified
deadline stop may retain partial verdicts; cancellation or an ambiguous
scoring error cannot produce a successful manifest or cause a retry.

Content Similarity's worker scores only the named prepared draw. It
reads both orders and the known-answer pairs with the admitted model and
returns the existing verdict and instrument CSV files with measured receipts.
It sends typed completion requests with a configured reasoning budget and
a strict JSON response schema: a YES or NO verdict and then a short reason.
The server handles template rendering and thought closure; the caller checks
normal finish and the exact answer object.
Closing-token proofs and native first-token diagnostics are retired. Historical
rows remain readable and the chat policy stamp keeps their evidence separate.
TypeScript preparation reads the published day's text and threshold history,
not saved vectors. If that day exists, it calls the leased draw route of the
[owned Bun cluster listener](../cluster-stories.md#execution-boundary).
Only Council draw setup installs the listener and encoder and verifies their
assets.
TypeScript settlement calculates the thresholds from the same named evidence.
Guardrails keeps its prepared and standalone scoring operations.

The handoff checks run TypeScript callers on named UTC inputs and verify
preparation receipts, slice dealing and changed-input refusal. In-memory chat
checks cover both input orders, reasoning and JSON answer allowances, strict objects
and finish/refusal admission. Settlement checks cover the returned cohort,
historical rows and meaning-compatible fitting; shared delivery checks compare
landed Git bytes with verified batches on a disposable file-only origin.
A failed-tenant check gives the content-similarity judge a committed setting
that fails on its own, then checks that the Guardrails judge still prepares,
judges and publishes, and that the report names the failure.
The obsolete native scoring recording is not treated as chat evidence.

## Preparation authorizes work, not selection alone

The planner mints identity before producing a selection. The local `prepare`
command visits every selected judge/date once, rather than looping dates in
shell.

**A tenant's failure is that tenant's night and no one else's.** Whatever a
tenant raises while it loads, chooses its dates, draws a day or shuts down its
helper process is filed against that tenant: a `failed` receipt, a
`select_judge_work` record carrying the closed `raised` fault, and one
`unit-finished` event that names only the error type. The other tenants still
choose dates, draw, judge and publish. The step exits nonzero, so the run
stays red, but it still prints its completion marker because every tenant was
visited. Three failures are not a tenant's own and abort the phase with no
marker: cancellation or a phase timeout; a failure in the venue's own code
(roster, routing, ledger registry, receipts, files, events); and a tenant
failure whose own cleanup also failed (an `AggregateError` in its cause chain),
because a helper process the caller cannot prove is gone is not something it can
work around.

A tenant that cannot answer the schedule request - it raises, answers outside
its window or date budget, or does not fit the planning job's clock - is offered
the anchor date only, so that its failure has a judge and a day to be filed
under. The planner files that failure as the tenant's `failed` receipt, and
`prepare` finds it already filed and does not ask the tenant again. A tenant
whose package or committed settings cannot be loaded is filed the same way. A
shutdown that fails after every draw finished, with nothing left running, is a
diagnostic event and a red step; the days it had already prepared stay `ready`,
because their bytes were verified before the shutdown began.

The versioned `CouncilPreparationReceiptSchema` in
`packages/common-contracts/src/schemas/council-worker.schema.ts` binds the run,
attempt, revision, judge and date. Its state distinguishes:

- `ready`: the selected positive width and at least one validated task file.
  Only this state produces judging cells.
- `no_work`: zero width, optional bookkeeping files, and settlement with no
  shard reports. No model job, empty shard file or synthetic shard record is
  created.
- `failed`: zero width, no admitted task files and sanitized fault metadata.
  Domain settlement is skipped.

An absent expected receipt is unknown preparation, not no work. Collection
skips that judge/date's domain settlement, retains valid platform records and
keeps the invocation unsuccessful. A plugin that declined scheduling has no
selected date and needs no preparation receipt.

The local command prints `preparation_finished=true` only after every selected
tenant and date has been visited, failed ones included, or the selection is
empty. Its stdout is teed into
`GITHUB_OUTPUT`. Fanout explicitly uses `always() && !cancelled()` and requires
that marker, so ordinary preparation failures can leave the planning job red
while ready siblings still run. An aborted batch has no completion marker and
cannot dispatch. The matrix reads ready receipts, not selection alone.

At collection, a ready or no-work plugin receives its own preparation and
normalized shard reports. Report states distinguish `reported`, `refused`,
`missing`, `invalid` and `not_dispatched`. A complete failed or deadline-stopped
report is still a report, never a successful date. If the phase aborts before
dispatch, ready cells are not dispatched; the collector does not invent a
cause for a missing individual report. Valid independent work remains eligible
for publication after ordinary judge/date failures, with unsuccessful overall
status. An integrity failure refuses the whole publication, with one exception:
ledger evidence that fails verification refuses only the tenant that owns that
ledger, by [the rule below](#design-rationale-an-integrity-refusal-follows-the-ledgers-owner).
Cancellation remains unsuccessful and cannot authorize publication.

The validated `council-run-records` entry in `config/ledgers.json` consents to
the Data explorer. The site build copies its three compact indexes and the
files those indexes name inside the shared console window for ordinary panel
reads. The Data explorer can also read the compact files directly from the
configured repository without a site rebuild.
`page_weight.payload_ceilings_bytes` bounds each council index at 2,088
compressed bytes, twice the heavier generated index at the declared retention
limit: 76 daily entries weigh 1,044 bytes at Node gzip level 5, while 17 monthly
entries weigh 384 bytes. The existing page-ceiling contract test holds that
bound to the retention settings.
A query can group completed and failed steps, read the closed
`raised` fault, and compare counts and UTC instants. No exception text is
stored or shown. A record not packed yet reports missing data; an empty packed
span reports no rows, not a failed night. Isolated paused trials keep their
council records in the downloadable trial tree and publish nothing.

The canary builder reads the two named council contract fixtures from its
source checkout, not its working directory. A caller may place generated
digest and state files elsewhere without moving those recorded inputs.

### Design rationale: a tenant's failure stays with the tenant

Tenants share a venue, not a fate. One tenant's draw can hang, time out or fail
to shut its helper process down, and a night is worth running only if the other
tenants' work is not held hostage to it. Preparation therefore treats each
tenant's calls as that tenant's own and files their failures where every later
stage already looks: the receipt and record of the unit that failed. No new
field or vocabulary is needed, so the matrix, settlement and the report read a
failed tenant exactly as they read any other failed unit.

The line between the tenant's failure and the venue's is where the failure was
raised, never what it says. An error inside a tenant's own call is the
tenant's; an error in the venue's code is not, and is never attributed from
message text. The one exception inside a tenant's call is a failure whose own
cleanup also failed: the venue cannot tell whether a helper process is still
running, and every later step assumes none is.

### Events and exit codes

Every Council program writes one JSON event per log line on stderr.
The TypeScript caller retains the event fields read by the Council report.
The planner records dates and counts, the matrix records committed judge
declarations, each attempted unit records its result, and the collector records
collection counts and publication status. No event carries article, judge or
source text. An exception carries only its type and place in the code.
Unstructured library messages are omitted, not copied into an event.

The workflow's key-value outputs stay on stdout. Each entrypoint writes its
final code, label and fixed sentence together in a `program-finished` event:
`0 ok` means every unit finished and the rows landed; `1 failed` means a unit
failed, or the rows did not land (stale or lost); `2 refused` means stopped
before any unit ran; `3 push_refused` means main refused every push, so nothing
landed. Collection combines the actual outcomes, worst first:
2, 3, 1, 0. A returned deadline stop earns 1, not success. The final event is
printed even when the configured log level hides routine progress.

The collector retains completed work from earlier and later judges and dates
after an ordinary failure. It receives both `--planning-result` from the draw
job and `--units-result` from the judging job, so a failed or
cancelled cell stays red. Verified sibling bytes can land after an ordinary
failure, but cancellation vetoes publication. Publication never reruns a
judge. An integrity failure that refuses the whole publication earns 1 and
publishes nothing; it cannot claim that no unit ran. A tenant's own ledger
evidence failing verification also earns 1, but the other tenants' files and
every council record still land. A raised unit emits one failure
event and files one failed council record before its exception escapes.

Before starting settlement, the collector checks for a distinct
shard integrity receipt. A veto must match the current admitted cell, the
original planner receipt and the exact producer event bytes. A missing shard,
an ordinary failure, or a refusal exit without this evidence cannot trigger
the veto. The gate runs without the optional Machine API or report reader;
it leaves downloads intact and records `integrity-refused` for the report.

Each entrypoint installs the shared text-free crash printer. Caught failures
become diagnostic events. An uncaught crash prints exception types and code
places, never messages, paths, source lines or notes.

### What a person reads on the collecting job's page

The Bun finalizer appends one Markdown summary to `GITHUB_STEP_SUMMARY` after
the collector exits. The collector still validates, settles and publishes once
with its original exit behavior. Only that command runs without the Actions
summary destination. A reporting error is visible but cannot change the
collector's exit or the files it publishes.

The report leads with the collector's terminal code and publication result
when the event agrees with the workflow step outcome. If delivery is confirmed
but its private push count is unavailable, the report says so without
inventing a count or starting another delivery. It groups selected work
by judge and UTC date, with folded shard details and error annotations outside
each judge's log group. No work, no report, an invalid report, refusal, a
deadline stop, failure and cancellation mean different things. An upstream
cancellation does not identify which shard stopped. A paused trial is
download-only. The report never copies an article, verdict or exception message.

`COUNCIL_EVENT_FILE` makes the shared event writer append declared events to a
transient JSON-lines file, even when the configured log level hides progress.
Its file writer is private, outside the process-wide logger registry, so log
capture or configuration cannot propagate its copy as a second console event.
The planner writes
`backend/var/council/outgoing/planner/events/planner.jsonl`.
Each judging cell writes
`backend/var/council/outgoing/shard-<judge>-<date>-<shard>/events/<judge>/<date>/<shard>.jsonl`.
The collecting job's own stream stays at
`backend/var/council/outgoing/collector/events/collector.jsonl`.

The planner and shard upload steps bind their exact report bytes to run,
attempt, revision and producing job or cell before uploading their existing
bundles. The event lines alone cannot identify an attempt; absent proof is
unavailable, and foreign proof or changed bytes are rejected. Receipt files
under `reporting/` affect only presentation, not the collector's artifact
admission or publication. Neither reader searches a directory for evidence.

The report verifies native hardware and task receipts against their expected
writers. An owned machine listener can retain its validated server observation
before cleanup; the renderer shares the Planner's presentation but does not
retain raw logs or infer readiness or task profiles from Parquet readings.
Unobserved readings remain unavailable. These files are not committed.

### Declared bundles keep transport outside canonical scratch

Active scratch lives under `backend/var/council/runs/<run-id>/<attempt>/`;
paused trials retain their invocation/judge-isolated roots described on the
[selection page](llm-council-dates.md#a-paused-trial-cannot-enter-publication).
Date/slot/judge helper addresses remain inside those roots. Reads compute
receipt and shard-file addresses from validated identities, never prior-run
discovery.

The planner uploads only `backend/var/council/outgoing/planner` as
`council-selection-<anchor-date>`. It contains prepared manifests, their declared
files, platform records and `events/planner.jsonl`, not a scratch-tree copy.
Workers download `council-selection-*` into `backend/var/council/incoming` with
`merge-multiple: false`. A singleton download extracts directly into that path;
multiple downloads retain artifact-name directories. The transport adapter
recognizes these layouts using only selection- and matrix-derived manifest
and event addresses. It refuses mixed layouts and collisions, never scans for
bundles or merges unvalidated files. Missing expected files remain missing
reports, not empty work. Before model setup,
`plan-council-run.ts verify-work` receives exactly the execution cell's
identity, including commit, and verifies its prepared work. Verification,
scoring and integrity corroboration require the original downloaded receipt
from that layout. An installed receipt alone cannot authorize work. The closed
`verify-work` event is not a shard exit report. Verification and execution
append to the same event file. The collector validates their exits separately:
successful verification still requires the actual shard's unit and exit,
rejected verification cannot be followed by successful work, and duplicate
verification/shard exits or unrelated programs invalidate the report.

Each worker exports only its own
`backend/var/council/outgoing/shard-<judge>-<date>-<shard>` as the existing
`council-metrics-<judge>-<date>-<shard>` artifact. No upload exclusions or
whole-scratch worker uploads remain. `CouncilShardFilesSchema` declares the cell identity,
part index, width and opaque file evidence, not the unit outcome. Each declared
file carries a relative path, measured byte size and SHA-256 digest.

The collector likewise downloads `council-*` separately into `incoming`.
It imports only named expected bundles: preparation expectations come from the
selection, shard expectations from the emitted matrix. Identity, width,
ownership and hashes are validated before declared files enter canonical
scratch. Absolute paths, traversal, backslashes, globs, symlinks, non-regular
files, duplicate destinations and judge/date namespace escapes are refused.
File declarations transport evidence; they do not grant publication permission.
The final downloadable results still include trial settlement and publication
receipts, even when collection fails.

No complete unit and exit report means **no report**, not success. A platform
kill may cause it, but the summary does not claim that cause. An explicit
refusal keeps its `2 refused` label, and a valid failed report keeps its failed
outcome. Unknown events, unknown fields, unsafe text and mismatched job
identities produce **invalid report** and a fixed error annotation; rejected
data is never rendered. Failed or incomplete expected reports keep publication
red, as does the upstream judging job's failed or cancelled result. The
collector step runs even after an artifact download failure, so missing files
are still reported. Publication keeps completed sibling work and never reruns
a judge.

## The tenant list, and the judge in it

`judge_names` is an ordered list of slugs in `config/llm_council.json`. It names
the judges the council hosts, in the order it runs them.
The content-similarity judge's declaration is
`config/judges/content-similarity-judge.json`: active, and running a model.
For scheduled work, an empty list, or a list with no active judge, is
still a legal night - the venue runs every step it always runs and judges
nothing.

The Council caller's roster reader validates the clocks, width, repair window
and date floor. The encoder study's config loader validates the file as well.
`config/idhazh.json` refuses a `council` block and names the council file.

### How a judge registers

A judge registers with four entries:

1. Its slug in `judge_names`.
2. Its declaration, at `config/judges/<slug>.json` unless
   [the roster names another path](#each-registered-judge-declares-whether-it-runs).
3. Its worker name in `config/council-worker-routing.json`.
4. One compiled entry in [the judge registry](../../../tools/council-caller/src/judges/register-council-judges.ts),
   written in a file of its own beside it.

The registry entry is the only judge-specific code in the venue's tree. Every
venue step that needs judge work looks the worker up there instead of branching
on its name.

Table B - what a registry entry answers

| Id | Field | What the venue asks it |
| --- | --- | --- |
| B1 | `id`, `worker`, `routingVersion` | which judge the worker runs, and from which routing version a route may name it |
| B2 | `ledgers` | what it commits, which paths it may write and which ledger failures are its own |
| B3 | `load` | load its package and settings, choose dates, check that they fit a shard, and prepare one |
| B4 | `checkInput` | refuse prepared input that does not match the cell, before a model starts |
| B5 | `shardFiles` | which files a shard may return |
| B6 | `runShard` | score one shard in its own supervised worker and export the files |
| B7 | `openSettlement` | settle each date, including what a day with no work still checks |
| B8 | `runtimeModules` | what the cold CI runtime check imports |

[The entry's contract](../../../tools/council-caller/src/judges/declare-council-judge.ts)
owns the exact shape. Supervision and settlement stay with each judge. The venue
hands `runShard` its receipt check, model lease and task recording, so no judge
rebuilds them. A judge's preparation and listener load only when used, so a
broken package fails its own judge and not the others.

### Design rationale: the council owns its settings file

The workflow's settings and judge list live together, as the gardener's settings
and task list do. A judge's settings are not the venue's settings. Moving this
file changes neither which judges run nor what work fits inside a night.

### Each registered judge declares whether it runs

Every name has a declaration file, `config/judges/<slug>.json` by default. The
optional `declaration_paths` map in `config/llm_council.json` gives a judge
another relative path under `judges/`, such as a folder of its own. One
resolver serves every reader of the roster; it refuses any other path, and any
name `judge_names` lacks. A judge whose own package reads its file by a fixed
path moves that package in the same change. The council validates only
`lifecycle_status` and `runs_model` when reading the roster; both are required,
with no default. An admitted model-running judge must also name a preset in
`models_file`. That selection is validated before preparing work and bound to
the invocation, including the preset digest, model ID, weights digest and any
judge-local `server_overrides`. Older selections with no override still parse
as preset-only; no selection is reused across schema versions. A model-free
judge cannot supply either setting. An unselected judge's preset is not opened.
Registration order is preserved, and a repeated name is refused by name. The
[model file guide](../../concepts/config/model-file.md#council-selects-its-own-preset)
explains how the judge and Digest choose independently.

Table C - judge status

| Id | Status | Council work | Existing rows |
| --- | --- | --- | --- |
| C1 | `active` | Import, ask for a schedule, prepare selected dates, run ready shards, settle admitted work and publish. Start a model server only where `runs_model` is true. | Families must accept every committed ledger. |
| C2 | `paused` | No scheduled work or import. Explicit manual selection runs an isolated downloadable trial, with no committed output or production council record. Keep its name and file. | Readers, other writers, packing and ageing keep their own rules. |
| C3 | `retired` | As paused, for good. Keep the name and file; its package may stay. Never reuse its slug. | Keep row contracts while retained rows need them. |

Every scheduled step uses `CouncilConfig.running()` before resolving code.
The planning job logs each registered name and status to stderr, never to its
key-value outputs. A paused judge may have an unavailable or broken package;
the scheduled night never imports or checks it.

Scheduled planning validates the whole declaration set before asking for
schedules or preparing any work. A missing judge file, duplicate name,
unreadable roster, routing or ledger registry, or a judge with no compiled
route earns `2 refused`, with the configured judge's validated slug in the
diagnostic. A judge whose own package or committed settings cannot be loaded
does not: that judge is filed failed and the others are still planned (see
[preparation](#preparation-authorizes-work-not-selection-alone)). The CI
cold-runtime check still refuses such a judge before it can merge. Neither the
diagnostic nor the output includes exception text.

An active judge whose own ledger belongs to a paused or retired family fails
alone: it is filed failed and writes nothing. The venue's own records belong to
the venue; if they cannot be written the night earns `2 refused`. A paused judge
and an active family are legal: the family may still serve readers and other
writers.

### Design rationale: a new judge starts paused

A new judge lands paused with its file and package. Activation changes its
committed declaration, not the router or registration. No named-decision test
enforces the change; the configuration and its history record it.

For example, `example-judge` can be registered after its package lands:

```json
{"judge_names": ["content-similarity-judge", "example-judge"]}
```

Its own `config/judges/example-judge.json` moves through these edits:

```text
{"lifecycle_status": "paused", "runs_model": false}
{"lifecycle_status": "active", "runs_model": false}
{"lifecycle_status": "paused", "runs_model": false}
{"lifecycle_status": "retired", "runs_model": false}
```

Pause again if a defect is found; keep all rows. On return, only nights inside
the repair window can be judged, so a pause longer than that window leaves older
nights unjudged.
Retire when replaced; keep both registration and declaration.

The caller resolves selected slugs to their compiled capabilities before
building the matrix. Missing or incompatible routing refuses the work before
model setup. Changing a judge's lifecycle requires no change to its route.

**The empty case is the test.** With nobody active, or every active plugin
declining, preparation finishes an empty batch and the matrix contains no
cells. Judging jobs are skipped; collection still handles the actual selection
and upstream results. No synthetic shard or no-work unit is invented.

## Tonight, and the older nights it repairs

A scheduled night offers a window; each active plugin selects its own dates
or declines. Prepare and settle use that judge's list, not a cross-judge union,
and only ready preparation creates cells.
A manual run selects one or more judges and exactly one date; active judges
publish, paused judges run isolated downloadable trials, and retired judges
are refused before work.

[Which judges and dates the council runs](llm-council-dates.md) owns the bounded
window, per-judge cap, manual inputs, identity-bound selection and trial isolation.
Those rules answer a separate question from the venue's clocks and publication.

### Design rationale: nobody has to notice a dead night

**Scheduled repair belongs to the judge's next schedule answer.** A judge can
select unfinished dates while they remain inside the offered window; the
council does not inspect its ledger or add a repair date. This avoids depending
on an alarm and a manual re-dispatch for every gap. Dates outside the window
need separate manual work. Artifacts from an older run are not resumed.

**An instrument change is still a person's decision, and it already is one.**
The model entry, the temperature, the prompt and the grammar all reach a runner
through a reviewed commit. A person approves the instrument at that commit, not
at 22:00 on a runner.

Each job declares only the permissions its steps use. The planning job
(`draw`) has `contents: read`. Judging cells (`judge`) have `contents: read`
and `actions: read` for artifact downloads. Only the collecting job
(`save_council_results`) has `contents: write`; it also has `actions: read`
for its downloads. Each declared block sets every unlisted scope to none.
Judge code runs beside fetched article text, so it must not hold a write token.
The default credential reaches each download by hand; there is no stored token.

**The uploads keep three nights instead of one**. One day expired
before the next scheduled run had even started, so a run that judged a whole
night and then died before committing left its verdicts where nothing could
reach them. Nothing in the workflow reads across a run today - a dead night is
repaired by judging its date again.

## The matrix is a flat list of cells

After preparation finishes, the planning job asks
[../../../tools/council-caller/src/build-council-matrix.ts](../../../tools/council-caller/src/build-council-matrix.ts)
which ready receipts authorize work, and publishes the answer as job outputs. A cell
carries five values - `tenant`, `date`, `shard`, `shards` (that tenant's own
width), and `runs_model` (whether this cell needs a model server).

**Not a cross product of three vectors.** A per-tenant width is not a third
axis: a product would hand every tenant the widest tenant's width, and a tenant
that runs no model would pay four weights cache restores for work that uses none
of them. So the width travels on the cell that uses it.

**The wave is the cell count under the platform's own twenty-job ceiling, never
the shard width.** Bound to the width, two tenants over two dates would be
sixteen cells in four waves - about 5.4 hours of wall clock for 81 minutes of
work, finishing after the next digest cron and across the scheduled prune. Bound
to the cell count it is one wave.

Actions refuses an empty strategy. The judging job explicitly overrides
dependency success with `always()`, refuses cancellation, requires
`needs.draw.outputs.preparation_finished == 'true'`, and requires a matrix
that is neither absent nor `[]`. Thus ready work can run after ordinary draw
failure, while no-work-only selections skip model jobs legally. Collection
still runs and receives both upstream results and the exact matrix.

## Units judge, and only the collecting job writes

Units run in parallel, one `llama-server` for each model-running cell, and
**none of them commits anything**. The TypeScript collector downloads each
unit's output and submits one verified delivery batch. Two processes never
share a path. Local preparation for labelling uses the same TypeScript planner
and [the named draw](../../how-to/label-the-similarity-holdout.md#get-a-draw)
without running a model or invoking collection.

Only a model-running cell restores and verifies the assets for its admitted
preset. The judging task owns the local native llama-server and proves process
ownership and loaded identity before sending summaries. It closes the serving
observation while the process is still running, then stops the child. Serving
lifecycle diagnostics are body-free CloudEvents. No Council HTTP wrapper is
involved. A model-free cell restores no weights, starts no server and keeps the
same timeout, preamble allowance and wrap-up reserve.

`fail-fast` is off. An ordinary unit failure does not cancel its siblings;
collection retains valid completed bytes. Cancellation and every integrity
failure except one tenant's own failed ledger evidence refuse the whole
publication.

Each started bounds, draw, judging or settling runner takes its own opening
fingerprint when host recording is enabled. It takes that fingerprint before
admission or later setup, so a refused unit can still deliver the opening
without a judge task measurement. Draw and settlement use the run's
opening UTC day for that fingerprint; a judging runner uses its selected date,
tenant and part. The same fingerprint can support several task rows without
becoming several hardware rows. The TypeScript caller retains the original
fingerprint receipt before the short capture listener closes. Work uses one
private listener with its admitted dates and does not repeat that capture.
Bounds work records `job_bounds`; reached
tenant work records `prepare-<tenant>`, `judge-<tenant>` or `settle-<tenant>` on
the judged day. The judge's existing model-call costs travel with its measured
task, while its outcome, coverage and verdicts remain in the Council's records.
Only a verified server contributes `serve-<tenant>` using its own final counters.
Host compaction keeps the generic pipeline, task and shard identity separate
from the actual workflow job label. The listener links only the exact
admitted opening from that runner.

**Writers declare their paths beside themselves.** Each loaded judge carries its
own `paths`, from its registry entry's ledgers, and the [tenant loader](../../../tools/council-caller/src/load-council-tenants.ts)
names the venue's two ledgers, `council-run-records` and `host-fingerprint`; their
staging paths come from the ledger registry. The collecting job uses these
independent declarations and returns without a production record or push when
no selected judge is active.
Paused trial settlement remains downloadable and never grants publication
permission.

Task Performance uses its own write declaration for the selected days and
each original writer. The collector verifies named receipts and exact
Parquet bytes against the selection and matrix before delivery. A missing
artifact supplies no reading; a wrong writer, changed bytes or an unsupported
host link refuses delivery. Paused observations stay under trial paths; without
an active selection, even shared control observations stay downloadable only.

**A declared directory is not permission to sweep it.** As the collecting job
finishes atomic writes, it verifies the exact file path, plain mode, ledger
envelope, writer and bytes under each owner's declaration. Only the active
files are offered together to [verified `persist-data`](committing.md#deliver-a-verified-batch).
The private candidate excludes unrelated staged and local files. Receipts
confirm bytes, never permission. A trial file, including its task or host
evidence, never enters the batch. No verified files means no delivery call.

There is one collecting job for any number of judges or shards. A tenant/date
failure does not suppress earlier completed bytes or later tenants/dates.

The collecting job starts with a shallow, blobless sparse checkout of `config`,
`.github`, the Council caller and its named TypeScript dependencies, and Git's
root-level files. It keeps a sparse index. Collection rechecks the selected model
overrides against the named historical help snapshot, independently of release selection.
After checkout, `GIT_NO_LAZY_FETCH=1` stops Git from downloading missing objects
implicitly; the collector's pinned reader sets it too. Planning and judging cells
keep their full checkout, with unchanged model, dependency and cache steps.

Settlement reads registered ledger files from the invocation's pinned commit.
The bounded reader checks only the tenant's named UTC days, compact indexes
and the entries selected by those indexes. It explicitly fetches an unavailable
named blob by object ID and verifies its bytes. An absent unindexed raw day
remains quiet; an unavailable listed object fails its read. A ledger file or
index whose bytes were read intact and fail verification refuses the tenant
that owns the ledger. A fault of the pinned checkout, of the origin's
configuration or of the tree (an entry that is not a plain file, or bytes that
differ from the tree) refuses the whole publication. The similarity judge
checks that the history it reads matches the thresholds the draw followed.
Imported source objects are not completed writes, and the delivery writer
independently confirms the whole batch on fresh main without rerunning a judge.

The reader refuses a file stamped with a row version newer than the one its
registration lists for that ledger. The canary ledgers' versions are the
writers' own constants. The two similarity ledgers' versions are hand-written
in `council-ledger-registration.ts`, because the reader's package cannot import
a service. Contract tests hold each to the version the compactor's row model
stamps, and the similarity ledgers to the version the similarity writers stamp,
so a writer cannot move ahead of the reader without a red build.

The Council caller's pinned-reader test uses a real partial clone and checks
quiet, missing and corrupt source data separately, and that a link or a
subdirectory in a day refuses the night while a stray plain file refuses only
its ledger's owner. The reader's own test checks which ledger each kind of
failed evidence names and that a fault of the source names none. The shared
delivery test confirms the whole batch on a disposable origin while unrelated
promised objects remain unread.

**The collecting job hands each tenant the identity it files under.**
The collecting job builds one writer identity for the night: `run_id` the
council run, `job` `save_council_results`, `shard` 0, the run's attempt, and the
commit the job checked out. It files the Council's own record with it and uses
it for each tenant's completed rows. A tenant names its own producer and
changes nothing else, so every raw file the night commits says which run, job
and commit wrote it. Similarity settlement files the night's pair verdicts
and threshold row this way.

There is no regeneration command on that call. The council is the only writer of
a tenant's own ledger and `concurrency` runs one council at a time, so a lost
race is a race against a digest run - which writes none of these paths. Replaying
what this run wrote onto the new base is the whole of what is needed.

### Design rationale: an integrity refusal follows the ledger's owner

The refusal exists so that nothing built on evidence that failed its checks
reaches main. Withholding the whole night serves that only when the failure
could have touched every tenant's output. When it can have touched one
tenant's output, withholding the rest adds a cost and no protection: tenants
whose own evidence read clean lose their night to a neighbour's corrupt file.

**The rule.** A failed ledger check refuses only the tenant that owns the
ledger, and only when all three hold:

1. The pinned reader read the ledger's file or index intact from the pinned
   tree, and the bytes then failed verification: location, writer identity,
   readable version, digest or row checks, or a plain file in the ledger's day
   directory that no writer names. The reader raises this refusal where it holds
   the failed bytes, and the refusal carries the ledger's registered name.
2. The ledger has one owner: the only selected tenant whose own committed
   ledgers share its family in `config/ledgers.json`. A ledger in no tenant's
   family, or in a family two selected tenants commit to, has none.
3. That owner is the tenant that was settling when the read failed.

Anything else refuses the whole publication: a fault of the pinned checkout, of
the origin's configuration or of the Git tree, whatever the name of the entry at
fault; an artifact that was refused or could not be admitted; a worker's
integrity veto; prepared work that fails its checks; and evidence of a ledger
that belongs to another tenant or to no single tenant. An object that cannot be
fetched is not an integrity failure: it fails the unit that read it and the
other units still settle. Cancellation still authorizes nothing.

**What a tenant refusal does.** The owner publishes nothing for the night. Every
file it sealed on any date is withdrawn and the receipts are rewritten without
them. Its remaining dates are not settled. Each date whose files were withdrawn,
and each later date it skipped, is recorded failed with the refusal's type; a
date that had nothing to do keeps saying so. The run exits 1. The other tenants'
files and the venue's records, failed ones included, still land in the same
verified batch. The `unit-finished` and `rows-collected` events and the venue's
record rows are therefore filed once every tenant has settled: the refusal can
arrive on a later date than the work it withdraws, and a record must describe
what was published. A night that is refused whole files none of them and
delivers nothing.

The diagnostic and final `unit-finished` events, existing job summary and saved
failed settlement row carry `refused_ledger`: the validated registered ledger
name, never exception text or a file path. Withdrawn and skipped dates carry the
same name. Unrelated failures do not acquire a ledger name. The retained
`CouncilRunRecord` stamp advances independently of preparation receipts and
shard manifests; each stamp follows changes to its own shape. Older events and records without
the field read as no ledger known; compaction preserves their original stamps
and writer identities without backfill or history rewriting. The Operations
view still reads its existing step and outcome fields.

**Why the owner's whole night, not only the failing date.** A tenant's dates read
the same history. Keeping an earlier date's verdicts would publish work built on
history this run has just found corrupt.

**Why attribution comes from the reader, never from a message.** The reader is
the one place that knows which ledger's bytes failed. Error text is never
evidence of who owns a failure, and fetched text never reaches the decision.

**What this gives up.** A malformed return from one tenant's shards still
refuses the whole night, because the venue cannot tell a faulty worker from a
tampered artifact. Narrowing that needs evidence the artifact checks do not
carry.

**Why the reader's ceiling has tests.** A reader that refuses a file for being
newer than the version it knows turns every writer change into an outage unless
its ceiling moves with the writer. The contract tests make that a red build
instead of a red night.

## The clock a unit stops on, and the upload that runs either way

**The venue owns every clock here, because the venue owns the runner.** The job
timeout, the checkout, the install and the weights restore are all the council's
and no tenant can see any of them, so `shard_timeout_minutes`,
`shard_preamble_minutes` and `shard_wrap_up_minutes` sit in
`config/llm_council.json`. The first is how long GitHub lets a unit hold a
runner. The second is what the venue has already spent before the judging
process starts. The third is the reserve: how much a unit keeps back for writing
its records and getting its artifact away.

**What crosses to a tenant is one instant, not three knobs.**
[the Council caller](../../../tools/council-caller/src/run-council-shard.ts)
subtracts the preamble and the reserve from the bound, adds what is left to the
instant the unit's own process began, and hands the result over. A tenant handed
an instant needs no config block and no config reader to stop on time, which is
how the scoring service can stop without reading the venue's timing settings.

The job limit is 330 minutes, up from 200 and 30 minutes below GitHub's 6 h
ceiling. The 13-minute preamble and 12-minute wrap-up reserve are unchanged,
so judging has 305 minutes instead of 175.

### Design rationale: the preamble is a clock, not a bigger bound

Until 2026-09-21 the window was the bound less the reserve, and the zero was the
process. Those two do not meet: the platform starts counting at provisioning and
the process starts after a checkout, a weights cache restore, a checksum verify
and a health poll. So the in-process deadline landed **after** GitHub's own kill
whenever the model was slow to load, and the protection was inert on the one
night it was for.

The fix is a third clock rather than a bigger bound. Measured worst case for
those four steps is about 12.1 minutes - provisioning 0.41, cache restore 0.63
to 1.58, checksum verify 0.12, and a health poll bounded at 10 - so the default
is 13, one minute above it.

The longer job limit gives slow shards more time to finish without raising
the pair budget or changing shard width. It is an upper bound on runner
occupancy, not a throughput estimate or a guarantee that every pair finishes.

**Nothing in the council checks the instant it handed over.** Only the tenant
knows what a unit of work is and where stopping leaves a readable result, so the
tenant reports which outcome it reached and the council files that answer rather
than inferring one from its own clock. A tenant that ignores the instant is not
stopped early - it is killed on the platform's clock instead, which is the case
the reserve exists to avoid.

**And the upload runs whatever happened to the unit.** It carries `always()`,
because the exposure was never the collecting job dying - it is a unit dying.
Without it a unit that spent most of `shard_timeout_minutes` and judged
every pair it reached ships none of them, and tomorrow's run pays for that work
a second time.

## Design rationale: named for the room, not for this month's job

The shards split a list today and never confer, so `judges` is the more literal
word for what is on disk right now.

**What is coming is not one question.** This loop argues a case, and a case needs
something to adjudicate it - a model, a panel, or a plain heuristic - and some of
those paths put a person in the loop. One roof for all of them, named for the
room rather than for the one job being done in it this month.

`CLAUDE.md` section 1a permits this: a model verdict may run in a production
workflow and may determine publication.

**The test every name here has to pass.** A word earns a name only when its
ordinary English meaning is what the thing does. Where a reader has to know
which other field a word was borrowed from, it is a second name for something
that already has one, and the fix is to delete it rather than to find a better
borrowing. `council` passes on the plain meaning: a council is a room where a
case is heard.

## The venue and its tenants are separate things

The Council caller owns selection, runner evidence and delivery. The compiled
judge capabilities own the meaning of their inputs and rows. The venue's
retained record names the judge by slug without including judge-specific
metrics; publication still validates the actual row family and writer.
The caller takes the venue's file helpers - named slots, bounded reads and byte
proofs - from `services/serve-pipeline-apis`, never through a judge's package.

Four layers - three of them the council's and one the tenant's - and which one a
reading belongs to is decided by what the reading is ABOUT, never by what
executed it.

| Layer | Owns | Stored |
| --- | --- | --- |
| Council pipeline observability | Did the pipeline work - which steps started, which finished, which stopped on their own clock, what each cost | `state/raw/council-run-records/`, later packed under `state/compact/council-run-records/` |
| The tenancy protocol | The shape a judge presents: its slug, width, publication paths and named inputs, schedule, preparation, execution and settlement. Declared by the council, implemented by each judge, and it names no judge | code, not data |
| The shipping capability | The plumbing only. Takes a validated row a judge hands it and gets it committed. Declares nothing about what is in it | code, not data |
| Judge metrics | Entirely the judge's - its units, its funnel, its own contract | under that judge's own slug |

A judge that runs no model files a row with no model columns, and the council's
record is unchanged.

**Why the separation is not a matter of taste.** A first draft put a judge's
funnel and its historical native first-token margin on the council's own row. That margin meant
"the grammar chose and the model did not" for a judge whose emitted token is the
answer, and "a legitimate middle score" for a judge whose spread of scores is the
answer. One column, two instruments, and any total taken over it adds them
together. So a shared judge-metrics contract is refused rather than deferred:
the column would not be wrong on the day it was added, it would go wrong on the
day a second judge filled it.

Which ledger each reading lands in is
[../../concepts/telemetry.md](../../concepts/telemetry.md#where-a-judging-night-files-what-it-measured).

## A unit uploads what it measured, and the collecting job commits it

Each unit declares its own output files on its runner. The council exports a
validated outgoing bundle, and the collecting job imports its named files
before filing permitted completed rows through the ledger door, into the
ledger the tenant named, under the date it judged.

**An artifact rather than a commit, and the reason is that a commit would not
reach the reader.** Every checkout in this workflow names no ref, so each job is
pinned to the commit the run was triggered at. A unit that commits its rows at
22:40 puts them where a collecting job checked out at 22:00 cannot see them, and
the counting step decides whether every unit reported by counting the files it
downloaded. Moving the rows into the tree does not make them safer; it makes
them unreachable.

The tenant's own slug is a directory level inside each upload, so two tenants'
first unit land beside each other rather than on top of each other.

### Design rationale: declared files, not a carried scratch tree

A runner disappears after its job, so a file that a later job needs must be
declared and transported. Copying all scratch would also copy unrelated,
downloaded or stale files and could let an artifact overwrite a sibling's
authorization. Separate incoming, canonical and outgoing roots make validation
precede installation; the
[bundle rules above](#declared-bundles-keep-transport-outside-canonical-scratch)
define the only files that cross.

Plugins use `council.session` helpers for their date/slot/judge paths inside
the current invocation root, then return the exact files they produced.
`<date>-<tenant>-<unit>` filenames retain the existing two-digit unit suffix;
the invocation root supplies run/attempt isolation. The selection slot remains
a task namespace, not an upload-exclusion rule.

### Design rationale: the upload, and what would make a commit the better answer

**The pinned checkout is the whole reason, and it cannot be edited away.** A
commit is the obvious alternative and it is not a preference the design turned
down - it does not work. Every `actions/checkout` in this workflow names no
ref, so each job reads the tree as it stood when the run was triggered. The
collecting job decides whether every unit reported by counting what it
downloaded, and it is reading a tree from 22:00; a row a unit pushed at 22:40
is not in that tree, so the count would say a unit went missing while its rows
sat on `main`. The judging job's permissions hold this shut: it has
`contents: read`, so nothing it runs - a `run:` body, a composite action or a
script that action calls - can push.

**It is not about a merge conflict.** The council used to argue this as many
writers racing into one union-merged day file. That premise died on 2026-09-19
when the union merge driver left the judged-pairs ledger, and quoting it today invites a
reader to retire the guard along with it. The conflict that segments exist to
solve - more than one job committing into one ledger file - is priced in
[its own rationale below](#design-rationale-the-councils-own-path-not-a-segment-per-writer),
and the council has one committing writer either way.

**What would change the answer**, as a condition rather than a preference: a
checkout here naming a ref, so a later job could see commits made during the
same run. Nothing needs that today, and taking it costs the property the pinned
checkout buys - every job of one night reads one tree, so two units cannot
disagree about what the repository contained. The cheaper triggers are the
artifact's own limits: an output too large to upload, or one that must outlive
the three nights these uploads keep.

## The venue keeps its own record of every unit it ran

The council starts a clock and calls the tenant. On the way out, it ships a row
for that step to the collector. `sealCouncilBatch` files the date's rows through
`persistLedger` under `state/raw/council-run-records/`; the Gardener later
compacts them under `state/compact/council-run-records/`. The row says which step ran, for
which tenant, how it ended, how long it took, and what the work inside it cost
the model. It says nothing that needs a name for the unit of work, so it reads
the same whether the tenant made four hundred model calls or none.

Each selected date attempts preparation, then only admitted ready/no-work
preparation reaches domain settlement. Ready work has one evaluation step per
part of its split. The row names one of `select_judge_work`,
`evaluate_work_part` or `combine_judge_results`. Only an evaluation row carries
`work_part_index`; every row carries `work_part_count`. Ready work uses the
admitted positive width, while no-work/failed preparation and zero-work
settlement use zero. A shard row always requires positive width and a valid
index. Retained positive-count no-work rows and rows without `fault` stay
readable under the [schema compatibility rule](../contracts/schemas.md#council-invocation-and-retained-record-compatibility).

**The cost cells come off what the tenant handed back, and out of nothing else.**
The council opens no ledger of a tenant's and reads no field of a tenant's own
contract. A tenant with no model hands back empty cells, and empty is not zero:
zero would read as a model that answered nothing, which is a different fact and
only one of the two is a defect.

**A step that raises files one failed row before its exception escapes.**
The outcome vocabulary is `completed`, `stopped_on_deadline`, `nothing_to_do`
and `failed`. The `fault` cell is `raised` exactly when the outcome is `failed`;
it is empty on every other outcome and on rows written before this field
existed. No exception text, type or code place enters the row. Without a
returned result, model cost cells stay empty, not invented zeros.

The venue attempts to file each result once. A filing failure never reports
success and never retries the unit. If both work and recording raise, both
exceptions escape together. Completed sibling records stay intact. Selected
active records follow the existing collection and Git publication path. The
collector files the night's rows once every tenant has settled, so a record
never describes work the night later withdrew (see
[the ledger owner's refusal](#design-rationale-an-integrity-refusal-follows-the-ledgers-owner)).
Failed paused-trial records stay inside that trial's run and attempt root,
including the narrowly permitted raw writes into a paused family; they never
enter a publication request or receipt.

A platform kill cannot write a row. For evaluation, a missing row against
`work_part_count` means no report arrived; it does not prove what caused the
absence. A returned deadline stop still files its reported result and cost.

**The raw ledger is not seeded with a `.gitkeep` or a header-only file.** A
header with no rows under it is a real day to the partition walker, so one
would put a permanent day in the prune target and the day inventory that no
council run ever had. A night with no hosted tenant therefore writes no file;
the commit step skips the absent path.

### Design rationale: the venue files the row, not the tenant

An earlier draft had the judge's own stages write this row. That made the
venue's record of a unit depend on a tenant's diligence: a judge that forgot the
line, or died before reaching it, left nothing behind at the one moment the
record mattered. The council owns the invocation, so it owns the outcome - the
row is filed on the protected exit path, and it survives anything that goes
wrong after the tenant handed its result back.

**`judge_id` is in the settlement key**, beside the date, the run and the unit
number. One council run has one run id, so on a night hosting two tenants,
tenant A's first unit and tenant B's first unit carry the same three cells - and
the pass that drops repeated rows after a merge would delete one of them. The
slug is what tells them apart. It is recorded rather than checked: the council
writes down who ran and never declares who may exist.

**No machine is recorded per unit.** The runner pool is already characterised by
the digest pipeline, and the bandwidth probe that would fingerprint it wants
1.9 GiB on a job whose two processes already hold up to 9.02 GiB of anonymous
memory in 16 GB. The council's data is discardable, so the reading is not worth
the only memory risk in the design. Carmack, 2026-09-21.

## Design rationale: the council's own path, not a segment per writer

The digest pipeline gives every writer its own file inside the day, a raw file
the ledger door names under `state/raw/<ledger>/<YYYY>/<MM>/<DD>/`. The council
does not need one per unit, and one reason survives.

**A segment solves a conflict this workflow does not have.** It exists for the
case where more than one job commits into one ledger file - the digest pipeline
has four to eight committing units on one day. The council has one
committing writer, and its day file is already settled on every write by a key
carrying the run id, which is the property a segment exists to provide. The
council's record and the judge's pair verdicts now both file through the ledger door, where each write is a raw file named
for its writer, so no council write appends to a day file.

**The second reason went with the staging ledger on 2026-09-22.** A compaction
verb used to fold every waiting segment of every ledger and delete what it read,
so a council run that compacted and then committed only its own folders would
have deleted the digest pipeline's transit copies while leaving the files they
were folded into uncommitted. There is no transit copy now - a segment is the
ledger - so a council run cannot damage a digest run this way whatever it folds.

**What would change the answer**, stated as a condition rather than a
preference: a unit whose output is too large for an artifact, or which must
survive the artifact's 24-hour retention. Neither is true today. Adopting
segments then also needs the collecting job to see commits made during its own
run, which it has no way to do.

## Design rationale: the night names itself

Every row this workflow writes carries a `run_id`. Until 2026-09-21 the council
had none, so the draw and the fit both read one off the published day's run
manifest - and a council row was filed under the digest run that published the
day it read. That run never drew a pair, never called a model, ran on a
different machine, and opened on a different day.

**The council mints its own name now.** Once, in the bounds job, from the day
the council RUNS and the run id the platform gave the run:
`2026-09-21-35534060762`. It is published as a job output and every verb that
writes a row is handed it, the same way the shard bound and the model refs
already cross.
[the Council invocation reader](../../../tools/council-caller/src/council-invocation.ts)
holds the one function that makes it, and nothing in it names a judge, opens a
ledger or resolves an ordinal.

Three things about the shape, each of which reads as the obvious answer and is
not.

- **The prefix is the day the council runs, never the day it judges.** A reader
  takes a run id's first ten characters as the day its run opened and measures
  the lag to publication from them, so a judged-date prefix would publish a
  standing lag of a day that nothing waited. The judged date is the `date`
  column, which is what routes a row to its ledger.
- **It is the platform's run id, never its run number.** The number starts again
  in each workflow, so a council name would eventually equal a digest run's id
  in a column that carries both meanings.
- **It is minted once, never per job.** The prefix is a day, so four jobs each
  reading the platform's value would split a run that crossed midnight across
  two addresses with nothing able to say the two were one night.

## What is heard here

| Case | Decides | Status |
| --- | --- | --- |
| Same-event pairs | which pairs the judge reads, and where its two thresholds belong, read by score slice | ships today, [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) |
| Topic-tree cases | whether reports belong together, so the topic tree can be scored and its join floors moved; the content-similarity judge answers them after its pairs | ships today, [judging the topic tree](../topic-tree-judging.md) |
| Summary fluency | a 1-5 readability score, summary only, sampled | design of record, [autotune-summary-quality.md](autotune-summary-quality.md) |

Every page named in the See also below describes a knob a person sets by hand
today. Where one of them gains a fitted line, this is the room it is fitted in.

## See also

- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the one case heard here today: how the nightly judge draws, reads and moves its two thresholds.
- [autotune-content-similarity.md](autotune-content-similarity.md) - the grouping rule that judge serves.
- [autotune-search-quality.md](autotune-search-quality.md) - research: what search returns, and a judge that would tune the similarity floor. Not built.
- [autotune-summary-quality.md](autotune-summary-quality.md) - the next-day fluency judge, and the loop it feeds.
- [autotune-story-prominence.md](autotune-story-prominence.md) - what decides a story's position, hand-set today.
- [autotune-feed-reliability.md](autotune-feed-reliability.md) - what decides how much a feed is trusted, hand-set today.
- [autotune-desk-assignment.md](autotune-desk-assignment.md) - what decides an article's desk and lens, hand-set today.
- [autotune-entity-linking.md](autotune-entity-linking.md) - what decides that a mention is an entity, hand-set today.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - the two loops, and where this one sits against the digest.
- [../../concepts/telemetry.md](../../concepts/telemetry.md#where-a-judging-night-files-what-it-measured) - which committed ledger each of a judging night's readings goes in.
- [../../reference/github-actions.md](../../reference/github-actions.md) - every workflow, its trigger and its schedule.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #2 (the 6 h job ceiling) and section 1a (what a model verdict may decide).
