# How completed output reaches the repository

**Last Updated**: 2026-12-20

Start here when a workflow delivers generated files. Python producers
validate the completed work and send it to the native `main` transaction.
TypeScript callers use
[`packages/data-delivery`](../../../packages/data-delivery/src/index.ts) when
they need Git or local artifact-directory output. The workflows are described
in [GitHub Actions](../../reference/github-actions.md).

Both paths require exact completed files and permissions declared separately.
The native writer builds a private candidate on fetched `main` without moving
the caller's HEAD, index or sparse patterns. It never reruns a producer.
Scheduled Digest publication and retained recovery instead use the same
[job-local Publisher](../../reference/api-routing.md#current-digest-publisher-family)
and its exact-base delivery batch.

## When committed data reaches the site

The Pages workflow publishes on a 30-minute schedule, after successful
`Content refresh` or `CI` completion on the default branch, or by manual
dispatch from that branch. Automatic runs accept generated data on already
deployed or fully CI-verified code; a pending or failed push CI still blocks
them unless a later full CI run passes. PR checks and merges do not start a
Pages run. A completion requests publication immediately; the schedule remains
the fallback because the scheduler can delay or drop a run under load.

Each automatic build republishes the site's committed copies.
The Data explorer also reads consented compact data from the configured
repository and, when `ledger.live_base_url` is set, overlays ephemeral intraday
snapshots published by `Live telemetry` to its single-commit orphan branch (see
[live telemetry snapshots](live-telemetry.md)). Ordinary console panels retain
their build-time compact copies and still wait for compaction.

## Evidence is not permission

An internal `PublicationRequest` carries the existing `WriterIdentity`, the
actual source data revision, independent write/delete declarations, confirmed
write hashes and modes, and source entries for completed deletions.
Declarations come from tasks, the ledger registry or registered tenants.
`state`, `state/raw` and `state/compact` are refused as permissions.
Gardener task ownership and its explicitly declared `appends_to` ledgers are
separate write permissions. A dry-run report can therefore land without granting
the task authority over another ledger.

The version `2026-10-09` `PublicationReceipt` holds only identity and exact
`relative-path -> SHA256` writes. It is an invocation artifact under `backend/var`,
not a publication ledger or authority to stage anything. Raw envelopes must
identify the run, attempt, job, shard and code revision that actually executed.

The [Host Probes recorder](../../reference/host-probe-api.md#record) returns
the exact completed Task Performance file in its job-local state root. It does
not stage or commit that file. For delivery or recovery, retain those bytes
and verify the file and writer identity under the approved raw prefix.
A recording retry uses the original root; it is not permission to re-create a
lost file under a different identity or publish a receipt alone.

Digest callers admit only their own accounting day's raw Task Performance
prefix and their declared operations, independently of the receipts. The
Publisher delivers [its terminal observations](../../reference/task-performance-api.md#time-a-task)
as an append-only batch, separate from the content candidate. Before delivery
it checks the exact registered path, stored-row digest, original file bytes and
complete pipeline/task writer identity. A host reference must agree with the
exact verified opening capture for the same execution. The opening can land by
itself, even if the job produced no closed task. Serving measurements go to
Task Performance without rewriting the opening. Ordinary digest publication
receipts alone do not authorize those task files.

The [gardener control append](idhazh-gardener.md#control-runner-evidence) admits
only named control receipts in the run's UTC day for the declared producer
attempts. Its raw host and Task Performance scopes do not grant any task-owned
write, delete or rewrite authority.

Native delivery checks worktree evidence, filtered Git blobs and candidate entries.
Only mode `100644` is accepted. Literal paths, whole-segment permissions,
symlink/junction parents, executable/submodule conversions, disjoint operations
and the absence of foreign candidate changes are checked before pushing.
Pre-staged files never ride along.

## The caller owns recovery policy

| Caller | What a newer main permits |
| --- | --- |
| Gardener | Reapply exact operations only while every target matches its source; otherwise skip the whole shard, including its record. Never rerun tasks. |
| Council | Reparent completed immutable bytes; refuse a different committed blob at the same UUID. Mutable tenant files need unchanged baselines. Never merge text or rerun judges. |
| Digest WORK | Preserve raw files and replay only named inventory changes through the existing inventory writer. Imported tip state is a baseline, not generated output. |
| Digest ASSEMBLE | Preserve completed raw/fragments/items and regenerate the derived set against fresh named inputs. Group saved summaries through the owned cluster and encoder APIs; never regenerate summaries. |

The rebuilt day determines which chart files to publish. Assembly writes
missing charts from saved decisions only for stories that still reference them,
preserves referenced chart bytes already on `main`, and records the inventory
afterward. The consistency check still refuses unreferenced files from `main`.
Grouping can hide an alternate telling from the main list; it does not remove
a chart that the stored edition still names.

The `story-clusters` observation is part of the digest candidate. The
publisher validates its exact digest, accepted base, recipe and execution
receipt. A rebuild reads the winning active slice and published addresses
before applying its saved fragments. It can replace its unpublished draft
but not an accepted raw file; the winning day sequence carries terminal
lifecycle entries forward. An unchanged result files nothing new.
If the fragment ledger is paused or retired, the Publisher refuses a changed
edition rather than publishing a day it cannot replay.

The selected Top stories and selection run observations follow the same
candidate rule. A run with zero selected leads writes no `selected-top-stories`
file, while every assemble run writes one `selection-runs` row (including
zero-lead and legacy-fallback runs). A rebuild may replace its own unpublished
observations, not an already committed raw file; every row must match the
candidate digest hash, run identity, and writer revision, and lead rows must
carry sequential slot positions `1..leads_selected`.

The [native corpus operation](../../reference/harvest-corpus-api.md) prepares
once from authenticated current-attempt Articles. Its output stays separate
from mandatory digest evidence and Pages inputs. Before the first candidate
and each ordinary push retry, the native digest publisher rereads the same
completed handoff and seal, checks the full writer identity and compares the
pinned manifest and named plain-file entries with the exact candidate parent.
It verifies LF part bytes, row arithmetic, preparation month and absence of a
receipt for that attempt in both the observation day's raw files and its
indexed compact periods. It never reruns harvesting or reopens worker inputs.

An unchanged parent permits the same prepared update to travel with the digest.
A changed corpus or expired preparation month drops the update and may file a
verified `corpus_changed` receipt with unknown snapshot readings. Invalid or
missing evidence drops the optional group; no observation is invented.
The private candidate receives exact part additions, obsolete-part deletions,
the manifest and the verified `applied` receipt together, without touching
active checkout files. A receipt cannot authorize corpus paths, and a corpus
update cannot land without its receipt. All optional verification Git operations
use an earlier cutoff that reserves the configured corpus `operation_timeout_ms`
for mandatory publication; reaching that cutoff drops the optional group.
The native writer uses the configured Parquet format and can check historical
JSON receipts. Selecting JSON for new writes drops the optional group rather
than silently changing its format.
Post-push verification checks mandatory digest operations only. A later corpus-
only advance cannot turn a delivered digest into a lost publication. Success
does not assert an unverified current corpus outcome.

A failed digest rebuild publishes no partial derived set. Rebuilding retains
the original producer's planner-derived shard count. The final site build
imports both public files and its raw state, indexes and index-named compact
heads from one observed published tip. An import validates all named local
files first and refuses foreign changes.

For selected input, the plan the planner's file makes lists the ordered items.
The existing digest publisher checks the completed fragment against that plan
and the candidate's exact base on first admission and on a changed tip. The
base digest and manifest must be
paired and name the same date. Items whose IDs the edition already holds are
dropped by the existing merge; the gate checks published URL keys only for the
remaining items. With no remaining items it does not
read the published ledger. A run present without its retained fragment, or a
retained fragment whose run is absent, refuses delivery. A day can
hold both Python-planned and TypeScript-planned runs: each keeps its rank
version, and the published items keep their IDs. If a fragment finished
before a run that published first, the manifest follows the rebuilt day's
run IDs, not the old block positions. A safe retry only regenerates derived
files. Retained assembly can reuse a byte-equal fragment when every fragment
item is in the edition at the same source address and every item attributed
to that run is in the fragment. It does not open the private selection again or
replace the legacy global source-health view.

Assembly recovery performs no corpus operation. It uses the same adapter and fresh-main preparation with the
plan its planner's selected-articles file makes, read in memory; no plan file is
saved or committed for it. The content run retains its source code revision;
the new raw writes and receipts carry the recovery execution's identity.
The utility never presents the source worker as the writer of new bytes.
The [manual recovery entry](../../reference/github-actions.md#assembly-recovery)
defines artifact validation and the checks that must precede its delivery.

The native recovery intake binds the saved selection to the source run, attempt
and revision, verifies each archive digest, and validates every worker member
against the shared handoff contracts before staging. It keeps the authoritative
worker matrix and each shard's original bytes for the same admission used by
current publication. The streaming archive reader rejects unsafe members and
enforces member and expanded-size limits. `config/digest-publisher-intake.json`
sets the shared Work member limits and separate compressed archive budgets;
the Publisher reads them from its verified execution revision. Cancellation
stops archive reads; its archive dependencies add no published-site bytes.
The native console band reads its completeness and decline-rate controls from
`config/digest-publisher-console.json`, alongside the existing appearance and
run settings from the execution revision.

Input windows include the planning readers' configured seen and published
boundaries, not only the console's shorter window. With unbounded published
history, raw days start at the existing configured `first_ledger_year`; all
packed heads come from the three validated indexes. No raw archive walk is
needed. Permanent readers likewise receive their index-named older heads.

The TypeScript Council collector serves any number of judges and shards. It
settles downloaded artifacts and submits one [verified batch](#deliver-a-verified-batch).
Later tenants and dates still run after a task failure; completed output can
land while that task failure keeps the job red. No tenants means no row and no commit.
Sparse tenant inputs are resolved separately, from named paths/periods/indexes
in the chosen source tree; an unavailable blob is an error, not absence.

Vector backfill prepares exact replacements for repaired days and their month
indexes in private scratch. The private `jsonc-parser` dependency changes only
the digest version and embeddings, keeping historical story bytes intact
without adding anything to the site bundle. Both candidate checks read the
canary list from the exact execution revision. On a newer base it preserves the prepared
bytes, refuses a competing change to a target, and refreshes the inventory
over the winning base. The pipeline-test
publisher checks downloaded artifacts, executed raw identities and declared
case roots before invoking the same publisher. A file whose bytes are already
the committed plain blob at its path is left out before the identity check: a
runner's checkout holds the day's earlier dispatches, so its artifact carries
their files beside its own. Empty artifacts, and artifacts holding only such
files, publish nothing; a different committed blob at an existing path and
foreign local bytes are refused.

## The deadline bounds retries

`config/push-retry.json` supplies monotonic job deadlines and configured backoff.
Normal digest publication and recovery both use the `assemble` writer key:
their retry budget is 30 minutes within a 60-minute job. That budget covers
rebuilding against the winner, candidate creation, push and verification.
A candidate is valid only for the exact tip of `main` it was built on, so any
commit that lands while one is prepared, such as the publisher's own
performance commit, sends
it back for another rebuild. A longer budget allows more rebuilds; it does not
make one cheaper.
Other writers keep their existing deadlines.
Digest rebuilds can [repeat full-text encoding](../cluster-stories.md#retry-cost-and-vector-reuse)
within that same budget.
An optional limit counts actual pushes, not preparation/fetch iterations.
Candidates have one parent: the fetched main used to build them. Pushes name
the candidate SHA and main explicitly, with `--no-thin`. Exact-base delivery
also leases the inspected parent, so it cannot replace a different tip.
A failed or uncertain push is verified against **all** exact operations; one
matching record does not prove publication.
After fresh-base preparation, completion is checked again. An empty operation
set returns `no-changes`; operations already present return `already-on-main`.
Neither creates an empty commit or spends a push attempt.

The invoking checkout's [data delivery config](../../../config/data-delivery.json)
is the single source of the Git `name` and `email` for Python publishers and
TypeScript planner delivery. Both set the author and committer explicitly and
keep that identity across retries, even when the candidate's base changes.
A missing or invalid file stops candidate creation without falling back to
local Git settings or inherited identity variables. A completed batch already
on `main` does not need a new commit identity. Live telemetry snapshots, new
corpus squash roots and prune records use the same file. Replayed commits
retain their original identities and dates.

Results distinguish `landed`, `already-on-main`, `no-changes`, `stale`, `lost`,
`integrity-refused`, `refused` and `preparation-failure`, with candidate/base/tip,
push count, refusal paths and preparation status. The shared publisher's
integrity result exits 2. The council translates that result after work to
failed, exit 1; rejected pushes with at least one actual push earn exit 3.
Its [own vocabulary](llm-council.md#events-and-exit-codes) keeps stale/lost work
red and combines unit failures with publication. Unpublished digest work exits
1. Gardener deliberately warns and exits
0 for stale/lost work, meaning SKIPPED rather than published; refusal exits 3.
Producer failure remains separate: gardener may publish completed diagnostics
after exceeding its download ceiling and still exits 1.
A fetch failure before a candidate is built is preparation failure, not proof
that main rejected a push. Gardener preserves its logged crash/exit-1 path.

## Adopting the publisher in another workflow

For a TypeScript caller, validate the producer's output and ownership before
calling `safe_persist_data`. Its input schema validates the in-process request;
it is not a persisted contract because no later run reads the request. The API
accepts explicitly named completed files and independently
declared whole-segment permissions, plus a caller-supplied Git committer
identity. Callers finish each file before handoff and do not change it during
delivery. Ordinary Git delivery remains append-only. It refuses immutable
collisions, writes unfiltered Git blobs and uses a private candidate on fetched
`main`. Artifact-directory delivery remains immutable and compares bytes
directly. The existing `safe_persist_data` destinations do not support
deletion; the exact-base API below is Git-only.

### Deliver a verified batch

The standard `POST /api/2026-12-06/persist-data` accepts only
`{files: [{source_path, target_path}], message}` in both modes. A trusted
producer first verifies the original writer's ownership and the completed
bytes. Then it calls `deliverDataOverHttp` from `@idhazh/data-delivery-api`
with the existing `root`, `directory`, `sourceRoot`, `permittedPaths`,
`files`, `message` and `run` inputs, plus `verifiedBatch`:

- `base_commit` is the full object ID of the selected `origin/main` commit.
  The checkout's `origin` must have one matching fetch and push URL.
- `files` contains the same exact mappings plus `sha256`, the lowercase
  hexadecimal SHA-256 of each completed file. Sources and targets are each
  unique. All targets stay within the independent startup permissions.
- Omit `replacement_baseline` for an immutable target. Supply
  `{mode: "100644", oid}` for an existing plain-file target, using its Git
  blob ID at `base_commit`, or `null` to require that target to be absent there.

The client passes the batch as `verified_batch` alongside `source_root` and
`permitted_paths` in the owned child's private startup JSON line. It must fit
the configured `max_control_bytes`, including the newline. The HTTP body is
still subject to `max_request_bytes`. The listener refuses any subset,
addition or changed mapping; order does not matter. A request cannot grant
replacement authority. Omitting the batch at startup selects the existing
append-only behavior, not an HTTP fallback.

The writer verifies each replacement declaration against the selected commit
and checks the completed file bytes again before writing Git blobs on each
attempt. Each latest `main` must descend from that commit. An immutable
collision or a changed replacement baseline refuses the whole batch unless
the target already holds its exact intended plain blob. A blobless checkout
can verify named modes and object IDs from the tree without downloading
untouched blobs. The private candidate retains those entries and verifies
every changed path and new blob. The verified push
names the inspected tip as both its expected current tip and its candidate's
parent. It cannot rewrite history. One candidate contains all pending writes;
only a fresh `main` with all the exact entries confirms delivery. Retries use
the existing configured deadline and backoff and never rerun the producer.
When the full backoff no longer fits before the deadline, no retry starts.

The HTTP response remains unchanged. The verified client throws
`VerifiedDataDeliveryFailure` for an integrity refusal
(`DATA_DELIVERY_INTEGRITY_REFUSED`, `HTTP 409`), a stale baseline or base
(`DATA_DELIVERY_STALE`), a landed candidate whose batch is no longer visible
(`DATA_DELIVERY_LOST`), or a deadline exhausted after a push without
confirmation (`DATA_DELIVERY_PUSH_REFUSED`). The last three still
return generic `HTTP 500`. The client requires one valid diagnostic from its
owned child and the exact response trace to distinguish them. Missing or
ambiguous proof stays a generic failure; the client never retries an HTTP
failure. Consumers use the typed error rather than reading diagnostic logs.
The owned child also reports the actual number of push invocations in a
versioned private outcome, bound to its startup nonce and the exact response
trace. A success must match the confirmed commit and complete target set.
An absent, foreign or ambiguous outcome provides no count and cannot
authorize replay. The HTTP status and body are unchanged.

### Deliver completed Python output to main

Pages outcomes, verified trials, Live telemetry run records, Gardener control
evidence and Gardener shards keep their admission and writer identity in Python.
Each producer starts one Bun child with the checkout and source root, sends the exact
named writes and their original Git evidence over stdin, and reads one
validated result from stdout. The child's write permissions come from the
ledger registry or declared task scopes, not from paths in the batch. Neither
the request nor the result is retained as a new artifact. Each caller still
reports its own terminal outcome.

The child uses the exact-base transaction on each inspected tip. Immutable
files already present with identical bytes are not staged again. A different
blob, unsafe parent, or clean filter that changes confirmed bytes refuses
delivery. Replacements and deletions must match their original plain-file
baselines unless all of the original operations are already exact. A stale
target skips the whole batch. The producer's source revision need not be an ancestor of the
new parent. It stays distinct from the candidate's single parent and from
the remote tip observed after the push. Only seeing the candidate in that
history and verifying all completed effects confirms that it landed. A
known rejection can retry within the original task deadline; a push whose
outcome cannot be verified never triggers another push. An acknowledged update
whose candidate or exact effects are no longer visible is lost, even when the
transport also reports a failure.
The separate Live telemetry snapshot branch and Gardener history rewrite do
not use this transaction.

### Land Work evidence from Assemble

The digest Assemble command is the one TypeScript caller of this transaction,
in the scheduled run and in retained recovery. Each Work shard seals its
completed Record, host, task, trace and
visual-attempt files as a flat `work-receipts-N` archive: the files plus a
manifest naming each by scope, file id and SHA-256. Assemble downloads those
archives with the run's other worker archives and admits one shard at a time.
It recomputes every directory, writer, target path and member name from
`config/ledgers.json`, the day and the authenticated run, so an archive cannot
name a path. A changed byte, an unnamed member, another shard's writer or day,
or a scope no Work shard owns refuses that shard alone; its siblings are still
admitted.

Before its first publication snapshot, Assemble lands every admitted shard as
one add-only batch with the Work deadline and the Work run's commit as the
source revision. Retained recovery reads `config/ledgers.json` from its own
checkout and fetches the Work run's commit by SHA. A path already on `main`
with identical bytes counts as
landed, so a repeat or a recovery is not an error. A path with
other bytes refuses only the shard that owns it, and the batch is tried once
more without that shard. The publisher adds a `publication.json` state entry
only for files confirmed on `main`.

Publication does not depend on this landing. A refused or unlanded outcome is
reported as a registered diagnostic and as the `work_evidence` step output, and
the workflow marks the job red only after the site is published and gated.
Recovery never needs evidence: a receipts archive that is missing, expired,
duplicated, unplanned or fails its digest or run binding costs only its own
shard's evidence. A private check admits and reports but lands nothing.

### Commit an exact-base batch

`commitPreparedBatch` accepts a caller-prepared `base_commit` and named
`add`, `replace` and `delete` operations. Its independently supplied
`permittedPaths` authorize each operation; the operation list grants no path
authority. Add targets must be absent on the base, replacements must match
their declared plain-file baseline (or require absence with `null`), and
deletions must match a declared plain-file baseline. Write sources are checked
again against their SHA-256 values before a private candidate is built.
Absent-path writes, including replacements with a `null` baseline, are checked
against Git ignore rules. Candidate creation tolerates missing untouched blobs
in a blobless checkout and verifies every named operation.

The fetched `main` must still equal `base_commit` before preparation. The
candidate must have that exact commit as its only parent, and a lease compares
the remote `main` with the same base when pushing. A concurrent change anywhere
therefore returns `base_moved`, even when it touches none of the operation
paths; this API never reparents or retries the batch. After a push, it rereads
every operation on the observed tip before returning success. A potentially
accepted push whose full operation set is not visible returns `lost`. Results
and typed failures include the observed tip when available and actual push
count; the caller owns any rebuild, retry budget and next prepared base. No HTTP
route or `safe_persist_data` contract changes.

The digest publisher fetches `origin/main` into an isolated base snapshot.
Private fetches do not move the checkout or its remote-tracking refs. The
publisher reads only explicit named files, verifies each plain blob,
and materializes them under a private scratch root. Named writes and deletions
are prepared with separate add, replacement and deletion permissions; existing
files supply their exact base mode and object ID, while an immutable add must
be absent. Preparation and check-only do not push. Delivery remains the sole
push authority. On `base_moved`, the caller fetches a fresh snapshot and rebuilds
the derived outputs; `lost` or an otherwise uncertain delivery must be resolved
before a retry. The caller supplies file and byte limits, a deadline and
cancellation, and disposes the scratch root when finished.
The fetch inherits trusted process-scoped Git configuration, including
credential helpers, as delivery does. Requests do not supply credentials or a
remote destination; fetch and push still require the same configured origin.

Private Publisher startup must verify the checkout revision and the current
selection's run, attempt and revision against the trusted job startup.
The configured assemble deadline starts once before candidate preparation and
continues across retries; a retry does not reset it. The Publisher measures
completion again for the candidate it rebuilds after a base move. It does not
re-date accepted run fragments or change the admitted source provenance.
Both native callers read `config/digest-publisher.json` from their verified
checkout for the named-file count, per-file byte limit and total read budget.
Assemble's Work evidence landing uses the existing
`config/push-retry.json` Work deadline and backoff.
Only a confirmed base move retries, with jitter so competing shards do not
replay together; an unconfirmed push is not replayed.
The native named-day gate bounds its input and the actual frontend projector
under the same candidate deadline. Cancelling publication also cancels that
projection.
After delivery, the final site build reads the confirmed revision, even if a
later writer advanced `main`. The shared resolver uses its publication
inventory, registry and compact indexes to name only published ledger windows
and the private console's build-time window. Missing data remains the site
reader's explicit gap; a missing index on a packed ledger is refused.
Named blobs are size-checked together before one bounded read that verifies
each object ID; adding an index does not add a Git process per file.
Story history batches the exact day directories in its configured window,
including days with no rows. It verifies their parents and reads only matching
plain files, without repeating a Git path lookup for each day.
The Console batches its selected manifest and ledger reads. Verified tree
entries and missing paths are remembered only within the pinned snapshot;
a retry reads them from its new base.
Scheduled publication and manual vector backfill use the same resolver.
Before delivery, the first build uses a private overlay: staged outputs take
precedence, and unchanged inventory files and state windows come from the same
exact base. The checkout receives no uncommitted candidate bytes.

The native digest candidate reads the named digest for each day in its UTC
calendar month from the same snapshot. It validates each day's identity and
excludes the day being rebuilt from the search-index inputs. Chart reads are
limited to paths derived from item identities in the existing edition,
accepted fragments and admitted rendered chart decisions; existing chart
bytes are returned for staging. These named reads do not discover orphan
charts. The candidate checker must independently inspect the bounded day
directory for them.

The caller may pass `{ signal }` as a separate trusted process-control
argument. Cancellation stops and reaps active Git work and prevents a new
push. Before any push, it returns the typed `cancelled` error. Once a push was
attempted, cancellation or a failed confirmation read returns `unconfirmed`
with the candidate commit, observed tip if available, and push count: the
remote may already have accepted it. The caller must not automatically replay
an unconfirmed batch; it must first verify that candidate and its required
effects.

After confirmed delivery, the native materializer reads the inventory and
explicitly named state inputs from the observed commit. It refuses foreign
local changes, preserves only completed writes proven by the invocation's
receipt, and removes stale state within the named scopes. Its private
worktree ref records the state baseline for a later materialization.

No job calls the shared digest-publisher Work adapter any more: Work writes
nothing to Git and Assemble lands its evidence, as described above. It accepts one verified file receipt per
output. Each adapter receipt carries `sourcePath` relative to the launched
`stateRoot`, repository-relative `targetPath`, `fileSha256` over the completed
file bytes, the `WriterIdentity`, `date`, `shard`, and the independent `scope`
name that permits that target. The caller supplies the trusted job identity,
date, named Work scopes, state root, and configured base-move retry limit.
Each scope names its authorized complete writer identity and paths; the receipt
must match both. Each scope writer must share the trusted run, attempt, revision
and shard; other writer fields may differ across scopes. The
adapter accepts independently verified Record, host, task, trace and other
completed-file receipts; their verification remains the caller's responsibility.
The adapter does not treat a ledger's logical `content_sha256` as the file hash
and does not require `row_count` for publication.

The adapter reads the fetched base's named `publication.json`, validates it
with the native inventory validator, and uses the native serializer to upsert
only completed state-file byte counts. It delivers that inventory with the
original immutable Work bytes. On
`base_moved`, it fetches again and rebuilds only the inventory from that fresh
tip. Work is never rerun, an existing immutable target refuses the batch, and
an unconfirmed post-push outcome is never replayed. Cancellation propagates
through delivery; an interrupted push retains its typed unconfirmed outcome.
Each state scope remains independently authorized; the inventory path receives
only its explicit replacement permission. Public dates, counts, and totals are
copied unchanged.

The planner's [availability calculations](../sources/feed-availability.md) are ordinary
immutable health-ledger output. Fetch, parse, collection, selection and health
recording make no Git commits; only final `safe_persist_data` delivery publishes
their completed metadata files.
Initial checkout acquires the required saved planner input at the code ref.
No planner acquisition, computation, report or artifact step invokes Git.
Output verification compares the saved writer metadata with the supplied
initial checkout identity, not a queried `HEAD`.
The gardener remains a separate final shard publisher: planner compact
replacements and deletions retain original-source collision checks, permission
checks and retries. They do not enter the append-only data delivery API.

The manual planner test workflow is a consumer, not an application publishing
stage. Finalization calls the
[safe-persist HTTP endpoint](../sources/feed-operator-api.md#safe-persist-http-delivery)
in its own supervised child after the collection listener has stopped.
The endpoint reuses the existing adapter, which validates exact completed
planner and host metadata against registered raw ledger prefixes, then calls the shared API. It does not
give the API planner registration or Parquet policy. Selected article text is
uploaded separately and is never part of the Git request.

The scheduled TypeScript planner and manual test use the same verified file
set. It includes the combined plan's rejection output only on completed
planning. For unconfirmed delivery, both can keep `current-run-files.json`
and the exact validated metadata bytes; the scheduled upload is limited to
that recovery directory. Git confirmation and retry compare the same files,
without running the planner again. If the runner disappears before a push or
upload, its local files alone do not provide recovery.
One workflow task calls this delivery endpoint and then the independent Markdown
renderer. Task consolidation does not give the Git API report or upload
responsibilities. The report precedes the artifact upload; cleanup waits for
confirmed delivery and preserves an earlier producer failure.

For a Python publisher adapter, use this sequence:

Prepare `.github/actions/publication-runtime` before starting native delivery.
It supplies Bun and the existing native packages. A built-site column check
still validates its own output; runtime setup does not validate a site.

1. Reuse an adapter when its policy fits. See
   [`gardener_publish.py`](../../../backend/utilities/gardener_publish.py),
   [`record_pages_publication.py`](../../../backend/utilities/record_pages_publication.py)
   for Pages publication run outcomes,
   [`record_live_telemetry_run.py`](../../../backend/utilities/record_live_telemetry_run.py)
   for Live telemetry run outcomes, or
   [`pipeline_test_publish.py`](../../../backend/utilities/pipeline_test_publish.py).
2. Declare the writer's owned paths and ledger prefixes independently of its
   output. Use the ledger registry's
   [`staging.staged_path`](../../../backend/idhazh/ledger/staging.py) where it
   applies. Do not grant blanket `state` permission.
3. Observe the real producer inside
   [`completed_writes.collect`](../../../backend/idhazh/completed_writes.py).
   Keep completed writes even on failure. Record the executed `WriterIdentity`;
   [`publication_evidence.save`, `read`, `identified` and `confirmed`](../../../backend/utilities/publication_evidence.py)
   retain receipts, check raw identities and construct confirmed writes.
   A receipt proves bytes, not permission.
   Telemetry projections use the shared observed atomic-write helpers without
   changing their paths, encoders or skip-if-unchanged rules. Direct file writes
   bypass observation: a changed projection would be omitted from the receipt
   and candidate, then refused as foreign local bytes by `published-inputs`.
   A clean build checkout alone would hide that refusal without publishing the
   update.
4. Build
   [`PublicationRequest`](../../../backend/utilities/publication_request.py)
   with exact hashes, independent write/delete permissions and the actual
   source data revision in `source_tip`. Keep the executed code revision in
   the identity. A deletion needs its source `Entry` and completion proof.
5. Choose recovery from the workflow's intent. `Write.immutable=True` retains
   completed bytes and refuses a different committed file at that name.
   Mutable writes and deletions reject a changed source baseline, as Gardener
   does. This path cannot rebuild inputs or merge generated text.
6. Load `config/push-retry.json` with
   [`push_retry.load_retry`](../../../backend/utilities/push_retry.py), then
   call [`publish_completed_main`](../../../backend/utilities/native_publication.py).
   Do not add a Git push loop. Keep producer failure separate from publication status:
   completed diagnostics can land while failed work still exits nonzero.
7. Test through a real local bare origin, not a fake Git result. Cover a stale
   source, foreign staged files, sparse checkout and immutable collisions.
   Start with
   [`land-completed-main-batch.test.ts`](../../../packages/data-delivery/test/land-completed-main-batch.test.ts).

Machine recording is a separate adoption step. Follow
[host-metrics](../../reference/host-metrics.md); adding the publisher does not
enable the expensive memory copy. Only jobs selected by its config knob copy.

## Design rationale

The candidate has no daily item-count veto: an item count does not measure
whether the published site fits. The built-site byte limit remains in force.

Overlapping runs can select the same item before either publishes. The gate
therefore admits what the existing merge can safely keep instead of refusing
the whole candidate. A retry uses membership containment rather than equality:
the retained fragment can include items the merge dropped, while the edition
attributes only the items that run introduced. Completed
fragment bytes, plan membership, paired base files and every other refusal
remain checked.

The data delivery API request exists only during one call, so its Zod schema and
inferred types live beside the delivery code rather than in the persisted
contract collection. The API does not know planner registrations or ledger
formats. A caller must first validate its completed output and provide
permissions independently from the output paths.

An exact-base batch is a single Git transaction because the caller's prepared
outputs may depend on repository inputs outside the operation paths. Reparenting
only the named files would publish results computed from a different source
revision. The delivery library therefore compares one prepared parent, refuses
an advanced `main`, and leaves rebuilding and retry policy with the caller.

Verified publication uses the same route and writer. The producer's verified
batch belongs on the private startup pipe because the HTTP caller only
requests delivery; it has no authority to change the allowed bytes or replace
a committed file.

The manual planner test workflow is the first Git consumer. Its adapter
confirms current raw UUID Parquet files against the registered prefixes and
their execution evidence. It passes only those exact files to
`safe_persist_data`; the API does not create raw-day indexes, host indexes,
inventory records, or article-text commits. Selected text stays in a separate
uploaded artifact. The planner input contract defines bounded day discovery
separately from compact-period metadata.
HTTP changes only that adapter's transport. The runner and existing adapter
retain repository, output, registration, committer and retry inputs; the request
names only the run, attempt and completed paths. A separate finalization child
preserves completed output after collection failure without restarting collection.

The configured identity belongs to the invoking checkout, not the reusable
delivery API or the fetched candidate base. This keeps generated commits
from claiming the workflow operator's identity and prevents a concurrent
change on `main` from changing attribution mid-run.

The Gardener's Python scheduler receives a TypeScript maintenance receipt
containing the verified compact bytes and exact source paths. It admits that
evidence before native delivery; the receipt is not a second publisher or
permission to alter another family.

The pipeline-test publisher asks that an artifact file belong to the invoking
dispatch only when its bytes are new to the repository. A runner gathers a whole
UTC day from a checkout that already holds the day's earlier dispatches, so
every later dispatch uploads their committed files beside its own. The
ownership check vouches for bytes about to enter the repository; a file that is
already the committed plain blob at its path adds none. Leaving it out removes
no refusal: every other file meets the same checks, and a different blob at an
existing path is still refused. The rule is not applied in `gather`, because
that runs beside fetched text and a filter that dropped this dispatch's own
files would publish nothing and still succeed.

Ordinary Git delivery uses a private index and checks exact changes rather than
rebasing a checkout, staging a directory, or resolving text conflicts. Those
approaches could discard foreign work or publish bytes no producer confirmed.
The completed-batch policy cannot widen the exact-base transaction or replay
producer work when a push is uncertain.

Work evidence is landed by Assemble, once per run, because shards that each
push to `main` move the base under every other shard and under the publication
candidate, and every move forces a rebuild. One add-only batch before the first
snapshot moves `main` once, and the candidate is then built on it. The landing
stays a separate commit from the publication batch so that a refused or
unconfirmed evidence file never blocks the day: the edition is the product, and
the evidence is its record.

## See also

- [The gardener](idhazh-gardener.md) - task ownership, sparse budgets and outcomes.
- [The council](llm-council.md) - one collecting job and tenant boundaries.
- [One visual, one file](one-visual-one-file-and-the-race-between-two-runs.md) - raced assets.
