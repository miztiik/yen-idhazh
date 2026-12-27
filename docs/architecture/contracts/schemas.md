# Contracts and Schemas

**Last Updated**: 2026-12-27

The persisted-shape subsystem: where the models live, how a schema is obtained from one, the small hand copy the frontend carries, and the tests that stop the two drifting apart. This is the operational home of Guardrail #3 (contracts before logic) and `CLAUDE.md` sections 1a and 10.

Concept-level *why* lives in [../../concepts/principles.md](../../concepts/principles.md) (principle 4). This page is the *shape*.

## One source of truth, and nothing generated from it

```
backend/idhazh/contracts/*.py <- Pydantic source for native Python payloads.
 |
 +--> Contract.json_schema() <- computed on demand; nothing writes it to disk.

packages/common-contracts/src/schemas/*.ts <- Zod source for planner and digest handoff and publication shapes.
 |
 +--> z.toJSONSchema() <- computed on demand; no Python planner copy exists.

packages/common-contracts/src/similarity-judge/*.ts <- shared judge row, settings and canary declarations.
 |
 +--> services/content-similarity-judge/src/declare-similarity-*.ts <- adapters; runner report stays service-owned.

frontend modules <- small hand copies of named payloads, each held in step by tests.
```

Change a native Python payload in its Pydantic model and a native TypeScript
shape in its Zod schema. Where the frontend copies a shape, change that copy
in the same commit and run the two binding tests.

**A contract produces its own schema.** `Contract.json_schema()` is `model_json_schema()` plus this project's canonicalisation - the `$id`, the `$schema` dialect, the version stamp and the changelog. A reader outside Python is handed one when it asks.

Zod schemas under `packages/common-contracts/src/schemas/` own
planner configuration, events, requests, private receipts, stage payloads and
the five planner ledgers. They produce JSON Schema, versions and changelogs on
demand. Python neither reads planner ledgers nor declares their types. The
Gardener validates and compacts planner files with the TypeScript ledger writer;
generic compact-index contracts retain their Pydantic declarations. The two
judge ledgers use the native declarations and historical bridge described
[below](#similarity-reason-compatibility), without planner current-only rules.

`PrivatePathSchema` in the shared primitive contracts owns the private
checkout-relative POSIX path rule. The listener package re-exports that same
schema for startup callers already importing its public API; the operator-ledger
command imports the shared owner directly.

The digest worker handoffs - `Article`, `Summary`, `EvalRow`, `ItemHealthRow`,
`VisualDecision` and `PipelineInputs` - and the published payloads `DigestDay`,
`DigestView`, `ConsoleBand`, `RunManifest`, `DigestRunFragment`, `SearchIndex`,
`DayMetrics` and `VisualData` also belong to Zod in
`packages/common-contracts/src/schemas/`. The worker and publisher validate the
same handoff contracts, including retained artifacts. Existing evaluation and
item-health ledger layouts retain their separate owners; their fields are bound
to the corresponding handoffs. This changes neither the saved wire shapes nor
historical read rules.

Independent Digest runs add two private, current-only Zod contracts, stamped
`2026-12-21` in `digest-stage-evidence.schema.ts`. The Plan sealer writes
`selection-evidence.json`: selection SHA-256, dispatch count, UTC day, resolved
Work controls and actual Plan writer and trace. The Work finalizer writes
`work-evidence.json`: the exact Plan reference and selection SHA-256, its own
writer and linked trace, and an ordered list of shard outcomes, each with its
items archive reference and its sealed receipts archive reference, or explicit
absence of either. The receipts reference is bound to the same Work attempt
and terminal job as the items archive; an unbound or ambiguous receipts archive
is recorded as absent, because receipts are evidence and never gate an edition.
Authentication comes from Actions metadata and
exact archive and member bytes, not trace IDs. These seals do not replace the
original selection or worker members.

Each Work shard also seals a private, current-only `work-receipts-manifest.json`,
stamped `2026-12-21` in `work-receipts-manifest.schema.ts`: the UTC day, the
shard's job identity, and one entry per verified file giving its scope name, its
ledger file id (none for the trace file) and its SHA-256. The manifest has no
path, permission or instruction. One derivation shared by Work and the Publisher
(`derive-work-receipt-scopes.ts`) turns an entry plus `config/ledgers.json`, the
day and the shard identity into the file's directory, writer, target path and
flat archive member name, so no reader takes a path from the artifact.

For Content refresh, the digest workers read the planner's selected-articles
file against `DigestSelectedArticlesArtifactSchema`
(`packages/common-contracts/src/schemas/selected-article.schema.ts`); nothing
persists a second plan from it. The TypeScript ledger retains signed scores;
publication adds the file's `rank_offset` to each article's base score for a
nonnegative published score without changing selected order.
`backend/idhazh/contracts/selected_articles_file.py` keeps a hand copy of the
fields, held in step by two tests; no production code reads it.

[`digest-content-labels.schema.ts`](../../../packages/common-contracts/src/schemas/digest-content-labels.schema.ts)
owns the new digest content-label shapes. Import it directly from
`@idhazh/common-contracts/schemas/digest-content-labels` to compose these fields.
An article requires `section_id` (one slug or explicit null) and `tags` (a list
of distinct slugs, possibly empty). The served-day `sections` list holds
distinct `{id, count}` entries keyed by slug, each with a positive integer
count. It can be empty, and null memberships do not count. This is a served
projection, not a second set of counts stored in the native day.
The [taxonomy](../../concepts/taxonomy.md#every-id-is-an-open-slug-and-the-vocabulary-is-this-file)
owns the vocabulary. The enclosing digest readers and projections own legacy
normalization and membership reconciliation. The current worker label exchange
and served digest use these declarations; historical labels remain readable
under the [classification rules](../../concepts/classification.md).

Transient evaluation API contracts live in
`packages/common-contracts/src/schemas/faithfulness-evaluation.schema.ts` (Zod v4
schemas for standalone HHEM document evaluation, health and bindings) and in the
`unieval/contracts/`, `serve_http/contracts/` and `shared/contracts/` children
of `services/summary_evaluator/src/summary_evaluator/` (Pydantic models for
standalone UniEval evaluation). Neither imports the backend or enters its
persisted-contract registry. The
[HHEM reference](../../reference/hhem-evaluation-api.md) and
[UniEval reference](../../reference/unieval-api.md) own their current fields,
versions and startup settings. Caller-saved responses are outputs of one run,
not inputs to a later run; adding such a reader requires a persisted contract
design first.

Transient text-analysis settings, HTTP, worker and CloudEvents contracts live
under `services/text_analysis/spacy/src/text_analysis/`. Their strict Pydantic models
own validation and on-demand OpenAPI schemas without entering the backend
persisted-contract registry. The API writes no service-side result or event
record; the manual workflow's same-run report and captured stderr are
caller-owned evidence. The
[text-analysis reference](../../reference/text-analysis-api.md) owns the exact
fields and vocabulary.

Current live spaCy health is strict; retained evidence has a separate exact
initial-shape reader. New feature and health declarations carry their current
date, while unchanged raw/event definitions and the workflow receipt retain
their own metadata. Older settings inherit their recorded feature defaults,
and historical term limits remain unknown. The native reader validates the
request, health and result together without rewriting retained artifacts.

The manual summary workflow's same-run preparation, generation, phase evidence
and combined report Zod v4 contracts live under `tools/summary-eval/src/contracts/`.
Named cross-package contract tests hold its faithfulness and UniEval wire copies
in step with `services/faithfulness-scorer` and `services/summary_evaluator`.
The [workflow reference](../../reference/summary-evaluation-workflow.md) owns
these disposable same-run artifacts. Neither scorer imports workflow contracts.

The independent generator caller owns its analysis request/result, event,
telemetry, environment and summary-workflow schemas in
`tools/summary-generator-caller/contracts/`. Similarly, the manual text-analysis
caller (`@idhazh/text-analysis-caller`) owns its caller configuration, dispatch
input, taxonomy-task and provider wire Zod schemas in
`tools/text-analysis-caller/src/contracts/`. Consumers import the defining
schema modules directly; there is no schema re-export file. Pure summary API
fields still come from the native API's model rather than a second declaration.
The [caller reference](../../reference/summary-generator-caller.md) owns saved
analysis compatibility and private reports.

## Council invocation and retained-record compatibility

`packages/common-contracts/src/schemas/council-worker.schema.ts` owns the
versioned selection, preparation receipt and shard file documents. Each is bound
to one run ID, positive attempt and Git revision; consumers require exact
same-invocation identity, current schema and selected cell/width agreement.
Old invocation artifacts are not resumed or migrated. Opaque file declarations
carry relative paths, strict nonnegative sizes and SHA-256 digests, not
publication permission. The [execution page](../publishing/llm-council.md#preparation-authorizes-work-not-selection-alone)
owns receipt states and safe transport; the
[selection page](../publishing/llm-council-dates.md) owns date authorization.

Retained council evidence has a different compatibility rule.
`CouncilRunRecord` and the `unit-finished` report event permit zero parts for preparation and
settlement; shard evidence still requires a positive count and an index below
that count. Ready work records its admitted width; no-work and failed
preparation record zero. Historical positive-count no-work records remain
readable without rewriting their bytes, and older council records without
`fault` still read with no recorded fault. `refused_ledger` is nullable on retained
records and events: older evidence means no ledger known. Only a failed
settlement names one, using the registered ledger vocabulary; diagnostics may
carry the same name. The retained record version changes independently of the
receipt and manifest versions. The [Council refusal rule](../publishing/llm-council.md#design-rationale-an-integrity-refusal-follows-the-ledgers-owner)
owns how the name follows withdrawn and skipped dates. Unknown preparation or a missing
shard report never becomes successful no work.

Run-local Council record CSVs and their TypeScript writer require the current
record shape and stamp. Their artifacts are bound to the run's source revision;
legacy-row acceptance belongs only to persisted ledger readers, not scratch
transport. This also keeps every newly filed row's stamp equal to its footer.

## Private judge evaluation documents

`packages/common-contracts/src/schemas/similarity-judge-evaluation.schema.ts` declares
`EvaluationSetSchema`, `EvaluationLabelsSchema`, `EvaluationRunSchema` and `EvaluationReportSchema`,
initially versioned `2026-11-05`. They are private documents, not production
ledgers or frontend payloads. Each has one named, minimal schema example;
empty examples are not annotation evidence or recordings. Nested selection
models validate the project-authored pair manifest without adding a fifth
retained document family.

The source hash covers exact snapshot bytes. The corpus hash covers canonical
source declarations and complete frozen cases. Input hashes cover both ordered,
sanitized production user turns; case hashes additionally bind the ordered
canonical article identities and explicit parent/mutation identity. Consumers
recompute these identities and `sanitizer_sha256`, the SHA-256 of the
implementation files of the shared `source-text` cleaner; a set frozen under
other cleaner files is refused.
Labels bind the canonical set and exact rubric; reports bind the canonical set,
labels and run, including their recorded versions. Omitted labels are identified
by the canonical JSON null hash and an explicit `missing_labels` blocker.
Every report requires `report_settings`, using the native
`ContentSimilarityEvaluationConfigSchema` from that same module for the actual scoring values, including
the input ceiling. These values participate in canonical report identity even
when interval bounds coincide. Readers never reconstruct them from inference
configuration or current defaults.
A stable capture filename hashes immutable run-header fields; the complete run
hash also covers its readings and final state.

The bounded-thinking policy records one request per order and whether the
server reported both token counts. A reasoning span no longer implies an
extra request. Older captures keep their original request counts and are
read under their recorded policy; the usage flag is absent on those captures.
Verdict-only chat policy `2026-12-10` and explained chat policy `2026-12-21`
share the `2026-12-10` capture envelope: one request, a usage flag and no native
token diagnostics. Reasons remain in the private raw response, not a new
evaluation field. The different policy stamp preserves request identity.

Readers retain versions and evidence as recorded. Compatible shape-preserving
documents continue to validate; a breaking shape change requires its read-side
migration in the same change. Unknown instrument provenance is never upgraded
to the current policy. Missing or invalid labels and unfinished captures cannot
acquire measured metrics. Exact request/response strings are private data and
are never replayed into a network request, trusted instruction or output path.
The [operator procedure](../../how-to/evaluate-content-similarity-judge.md)
owns freezing, blinded review, explicit capture and fully offline scoring.

## Recursive ledger types

Source tiers use positive integer identifiers. Historical digest items still
accept recorded `source_kind` slugs, but fresh items and the reader view omit
them. The source tier rules and historical read behavior are owned by
[../sources/source-classification.md](../sources/source-classification.md).

Saved similarity model identities use `Slug`, the same lowercase letters,
digits and single separating hyphens accepted for configured model IDs.
Readers validate the recorded spelling, never membership in today's selected
model file, so a row stays readable after the selected model changes. Fixed
judge software identities and verdict vocabularies remain closed.

A pair verdict carries four stamp columns that move together: `judge_model`,
`prompt_digest`, `grammar_digest` and `judge_policy_version`, the UTC date of the
judge interpretation the row follows. A pair no judge has read carries none of them, no
verdict and no agreement. A judged pair says its calls held the grammar exactly when both
readings are valid, and its agreement is checked against its two readings rather than
trusted. A runner report that names the current policy must have rates that follow from its
counts, and a rate is empty when its denominator is.

Both scores of a pair run from -1 to 1 because the draw meets
pairs below 0. A cosine or score within a billionth past 1 or -1 is folded back to the
bound, because two identical vectors can divide to one bit past 1.0; a value further out
is refused. No contract accepts NaN or infinity. A mapping cannot be a parquet column, so
`config_versions` (the pair verdict and the threshold-history row) and `canary_answers` (the
threshold-history row and the runner report) are each one JSON text, written compact with
sorted keys, no spaces and ASCII only; the contract refuses any other spelling of the same
object, so equal content is equal text. `canary_answers` is a positional list of six cells
per canary id, so a seventh cell would need a new version that reads six or seven. Native and
frontend readers accept those values before new writers emit them.

Threshold history has nullable sampled agreement, drift, calibration, known-answer,
draw provenance and feedback columns. Its key remains `(date,
run_id)`. The original attempt is in the raw writer envelope and is copied onto
each compact row, not replaced by the compactor's attempt. Old files can omit
diagnostic columns. Bounded reads and compaction preserve the row version and
interpret missing columns as null, never zero. A current row can also omit them.

Populated diagnostics must agree with their evidence. Slice totals close over drawn
and returned pairs; an unavailable join can keep a known draw size but no joined
readings. An empty pool or an incomplete baseline has no drift distances. A selected
prior fit with no eligible evaluation pairs keeps the reference and zero count, not
scores. A known-answer kappa score needs the saved expectations and both observed answers
for every expected pair, with a nonzero chance denominator.

`slice_outcomes`, `score_pool_histogram`, `score_drift_baseline`, `upper_fit_evidence`,
`judge_probability_evidence`, `canary_expectations`, `draw_sampling`
and `judge_feedback` are typed objects encoded as
canonical compact JSON text, rather than nested Parquet columns. They carry no article
text. `ScorePoolSchema`
(`services/content-similarity-judge/src/declare-similarity-preparation.ts`) uses the
same histogram in a separate, versioned document for one digest date, run and attempt. It is for a named opaque file
in the existing preparation receipt, not a ledger or a change to receipt authorization.
The judge's `diagnostics` settings have validated defaults for older configurations;
they do not change sampling, threshold movement or publication.

`draw_sampling` is the versioned `DrawSamplingSchema` document without a
change in shape: `date` (UTC), `run_id`, positive `attempt`, exact `merge_floor`,
unrounded `lower_threshold`, `lower_anchor` used for the grid, `half_width`, `pair_budget`
and ordered `slices` of `bucket`, `low`, `high`. The contiguous grid covers -1 to 1:
an interior edge belongs to the slice to its right, and 1 belongs to the last slice.
The cap is the pair budget plus one fallback interval per bucket: funded slices
cannot outnumber the pairs that could fund them. `feedback_source` is absent or the
exact prior digest, run and attempt whose hint actually changed the allocation.
Every positive measured slice matches the declared interval and bucket and the
counts close across all drawn and returned pairs.

`judge_feedback` is a separately versioned `JudgeFeedback` document. It has `lower`
and `upper` results under one optional `meaning_stamp` and `judge_temperature` with
the same types as `UpperFitEvidence`; frozen results require both. Each result records
`reference`, `target_yes_share` and an optional `unresolved_interval` (bucket and score
edges). `hold` records a `reason` and ordered `evidence_attempts`. `checking` and
`recommend` retain a `proposal` with `candidate`, score-ordered `affected_intervals`
covering the change, ordered `discovery_attempts`, the `proposal_attempt`, later
`confirmation_attempts` on distinct UTC digests, and `evidence_sha256`. `recommend`
means this frozen candidate is the confirmed score, not that Assembly adopted it.
All attempt refs have `date`, `run_id`, `attempt`. The digest binds the typed replay
inputs in exact order, including their identities, to the saved reference, target
and reading identity; it does not hash the Parquet file bytes.
A hint cannot cite a digest after its parent, a later Council run, or a later retry of
the same run. Raw writers reject such feedback using their writer identity. Readers
use the original raw or compact-row identity and log and discard only the bad hint.
Malformed or mismatched draw provenance is rejected, not treated as legacy. See the
[Judge producer and reader boundary](../publishing/how-the-content-similarity-judge-follows-its-thresholds.md#saved-draw-and-feedback).

`SimilarityRunnerRowSchema` in
`services/content-similarity-judge/src/declare-similarity-runner-row.ts` lives for one run: each runner ships one in its upload and
the collecting job reads them to build the night's threshold-history row, so it is in no
ledger. Its `canary_answers` holds the answers on the known-answer pairs that runner judged,
and it refuses an answer whose runner is not the report's own work part. A report shipped
without the column reads as no known-answer pair judged. The
[judge page](../publishing/how-the-content-similarity-judge-follows-its-thresholds.md) owns
the meaning of these columns.

The runner schema retains stem `story-similarity-runner-report` and stamp
`2026-12-10`; its ordered columns drive both the writer and CSV admission.
The judge settings and canaries are declared once in
`declare-similarity-settings.ts` and `declare-similarity-canaries.ts` in the
same service. Preparation, shards and review read those declarations.
Their JSON Schema ids keep the config file stems; their `version` fields
remain config revision dates, not new persisted schema stamps.
Historical runner fixtures and refusal cases are covered by the service's
native contract tests. Private evaluation fixtures and refusals use the
existing common-contracts tests.

The native ledger layer reads a Zod JSON Schema as a recursive tree: scalar
(`string`, `int64`, `float64`, `bool`), list or struct. Unsupported shapes fail
at the field path before any Parquet write.
`packages/ledger-file-writer/src/row-schema.ts` owns that conversion, and the
native binding test derives the same logical tree from Python-owned Pydantic
annotations for rows that Python still validates.

The published-column gate compares current files exactly. For older file
stamps, its recursive type check permits missing nullable struct fields,
including structs inside lists. Existing nested field order, types, nullability
and list element types must still agree; missing required nested fields fail.
This is normally a metadata check, not a row migration or a reason to rewrite
old files. Current host layouts also check the original rows
to tell a hardware-only file from a declared mixed pack.

When a Python-owned ledger becomes queryable, add its column projection to the
native publication gate. The binding test checks that projection against the
Pydantic contract's field types, nullability and schema version. A
TypeScript-owned ledger names its row contract there instead.

`HostHardwareRow` requires the dated `2026-11-26` stamp and generic pipeline and
task. An actual workflow job may differ from its task, or be null when unknown.
The original-envelope protocol permits that distinction only for the host
fingerprint producer and ledger. The `2026-11-28` `HostFingerprintRow` is the
normalized read view; it exposes hardware and retained model measurements.
The [compaction rules](../publishing/ledger-compaction.md#host-fingerprint-packing)
own how the two generations share a physical file without rewriting row stamps.

## What the frontend carries

**The machine record has one hand-written frontend type.**
`frontend/src/lib/console/machine/host-types.ts` declares `HostFingerprintRow`
and the two closed sets `SERVER_JOB` and `WATCHED_FLAG`. It owns types and
vocabularies, not a record loader. What each field means stays on the Pydantic
model.

`machine_memory_total_mib` records total kernel-visible RAM in MiB, not task
memory. Older rows retain their version and leave unmeasured capacity null;
the hardware hash is unchanged. The
[host collection boundary](../../reference/host-metrics.md#design-rationale)
keeps work and model readings out of native hardware captures.
Native questions in
`frontend/src/lib/console/queries/machine.ts` request the finite legacy CPU
columns beside the corrected columns. `frontend/src/lib/data/host-fingerprint.ts`
validates the source version and removes the legacy names before a panel uses
the row.
Historical fingerprints retain algorithm 1 and legitimate observed averages;
corrected counts, target constraints and reported maximum frequency remain null
when history never measured them.

**A closed vocabulary is copied as a frozen array, and the union its members form.**

```ts
export const SERVER_JOB = [
	'plan',
	'work',
	'assemble',
	'visuals',
	'runtime',
	'decide',
	'migrate',
	'run-tasks',
	'history',
	'save_council_results',
	'collect',
	'operator'
] as const;

export type ServerJob = (typeof SERVER_JOB)[number];
```

The arrays and their union types live in `host-types.ts`. `watchedFlags()`
returns a copy of `WATCHED_FLAG` for the machine cards. The binding tests below
hold both vocabularies to the Python enums, including their order.

`packages/common-contracts/src/schemas/host-fingerprint.schema.ts` is the strict
native host-row copy used by the fingerprint service. Its Bun checks validate
the named `tests/fixtures/host-fingerprints/host-schema.json` snapshot and real
Parquet readback. `test_native_host_snapshot_matches_the_authoritative_contract`
in `backend/tests/contracts/test_native_typescript_bindings.py` binds that
snapshot to the Pydantic model's field order, column types, nullability, version
and complete row. This binding runs in the existing backend gate; the isolated
TypeScript checks do not invoke Python.
The native console reader validates retained row identity and digest before
normalizing declared legacy host fields and removing the retired job clock.

**An optional field is copied optional.** Pydantic marks a field with a default as not required, so `cpu_model?: string | null` is what the contract says: the key may be absent, and present-but-null is the reading nobody took. A reader that fills every key says so by deriving from the copied type - `Required<HostFingerprintRow>` - rather than by declaring a second interface.

**The query door carries copies of the compact and live indexes.** `frontend/src/lib/data/compact-index.ts` mirrors the compact index, file and coverage shapes, and `backend/tests/contracts/test_frontend_index_shapes.py` holds that copy and its stamp in step with the Pydantic originals. `frontend/src/lib/data/live-index.ts` mirrors `LiveIndexSchema` in `packages/common-contracts/src/schemas/live-index.schema.ts`, which the live telemetry publisher writes, and `frontend/tests/live-telemetry.spec.ts` holds that copy and stamp in step. The planner uses the copies in `packages/common-contracts/src/schemas/ledger-index.schema.ts`. Consumers validate the current stamped shape rather than guessing. See [What an index entry says](persistence.md#what-an-index-entry-says) for the compact contract, [live telemetry snapshots](../publishing/live-telemetry.md) for the live contract, and [the door's read rules](../publishing/how-the-query-door-answers-a-panel.md) for its effect.

**The census row's column names are spelled once, in `frontend/src/lib/server/ledger-rows.ts`.** The door answers only the columns a read asks for, so `ITEM_HEALTH_COLUMNS` names every column `ItemHealthRow` declares, in its order, and `backend/tests/contracts/test_frontend_console_lists.py` fails when the contract gains, loses or renames one. `SCORE_COLUMNS` is built from the keys of `frontend/src/lib/console/eval-instruments.ts`, which the same test already holds to `EvalRow`. The host questions in `console/queries/machine.ts` name only the cells each panel needs, plus its finite legacy migration inputs.

## What holds the copy in step

Python-owned native payloads that need a TypeScript reader have strict
hand-written Zod copies in `packages/common-contracts/src/schemas/`. Python
remains their authority, and the named backend binding tests compare their
fields, nested types, required keys, nullability, defaults and vocabularies.
Planner contracts are the exception: TypeScript owns those schemas and their
tests, with no Python model comparison. Run `bun run check` and `bun test` in
the package; the backend gate installs its locked dependencies before pytest.
The remaining native copies are bound by
`backend/tests/contracts/test_native_typescript_bindings.py`.

A TypeScript reader of a Python-owned file may declare a read projection instead of
a full copy: only the fields it uses, with every other field ignored, so the owner can
add fields without breaking it. `WorkerSummaryReadSchema` and `WorkerHealthReadSchema`
(`packages/common-contracts/src/schemas/worker-item-output.schema.ts`) read the
worker's `<item_id>.summary.json` and `<item_id>.health.json`. The binding test
`test_worker_output_projections_name_only_fields_the_python_contracts_declare` holds each
named field to the Python model's name, requiredness, type and vocabulary.

### Task Performance

`backend/idhazh/contracts/task_performance.py` owns `TaskPerformanceRow`. Its
strict Zod copy in `packages/common-contracts/src/schemas/task-performance.schema.ts`
uses the same field types, null defaults, vocabularies and explicit versions.
Task Performance builds its [HTTP command](../../reference/task-performance-api.md#record)
from that native copy. New writes carry the current stamp and use exact
`llamacpp:` series names. A raw file's footer stamp and exact column schema
select its layout; the stored digest is verified before normalizing earlier
`server_*` names or defaulting absent measurements to null. The `2026-12-10`
native layout has neither the RAM capacity nor work-window columns. The
`2026-12-11` stamp distinguishes paired RAM, full ready-work, and ready-work
with the process inventory columns. The pre-sync ready-work and inventory
layouts with `server_*` columns are distinct from their native-series
counterparts. A new raw file always contains both inventory columns and
`task_cgroup`, even when null; no partial layout is valid.
Compaction checks the stored digest before validation; compaction and live
snapshots write the native names and nullable columns while retaining each
row's original stamp. Ordinary reads do not rewrite files.

Every terminal row carries its trusted UTC accounting `date`, `run_id`,
`pipeline_name`, `task_name`, `shard`, `task_kind` and `outcome`. The kinds are
`workflow-task`, `model-serving` and `judge`; outcomes are `success`, `error`
and `cancelled`. The writer files under the accounting day, which need not
match either observed instant, and supplies the attempt and work-unit identity.
The optional start and finish are UTC instants, ordered when both are known.
A `host_unit_id` is the original capture's work unit; the producer must verify
the capture belongs to the same run and attempt before including the link.

Workflow and judge rows require elapsed milliseconds. They can include model
call counts, input and output token counts, and aggregate model seconds.
Model-serving rows carry none of those phase fields. They require at least
one observed serving measurement: model load milliseconds, prompt totals, or
the complete generation pair, or an observed positive context peak. Serving
and judge rows both require a bounded
`subject_id`. See [model measurements](../../reference/host-metrics.md#retained-model-readings)
for the counters, their capture boundary and how a reader can derive rates.
Only judge rows can add drawn-pair throughput and the paired cgroup throttling
deltas; the [interval definition](../../reference/host-metrics.md#council-judging-throughput-and-throttling)
is separate from whole-task elapsed time.

From `2026-12-11`, `work_window: "ready-work"` requires both UTC endpoints
and is valid only on workflow and judge rows. `completed_count` is a
nonnegative safe integer or null and must be null without a work window.
The [Task Performance boundary](../../reference/task-performance-api.md#time-a-task)
defines which finalized items and verdicts are counted. Both fields stay
null on serving and other unmarked rows.

`process_measurements` is null or a list of up to 16 records with a role,
its zero-based instance slot, `cpu_time_ms`, and `rss_peak_sampled_kib`.
Role/slot pairs are distinct. Either metric may be null independently. The
list carries no PIDs, paths, command lines or process-lifetime readings.
`process_inventory_coverage` is `complete` or `partial` when the list is
present and null otherwise. Partial coverage preserves measured processes
and explicitly unknown instances rather than dropping valid task evidence.
Named measurements require ready-work and cannot duplicate the old flat
worker metrics.

`task_cgroup` requires ready-work. The optional struct uses whole microseconds
and bytes; it never serializes a system identifier or raw kernel input.
An unavailable observation cannot carry group values. See
[private workload accounting](../../reference/host-probe-api.md#private-workload-accounting)
for the verification, memory and limit rules.

Any kind can report machine-wide CPU busy and steal percentages. Worker CPU
milliseconds measure the sampled worker PID over the interval, excluding its
children; worker RSS is a sampled peak, not task-exclusive RAM. The optional
runner-visible capacity is a positive KiB count, present only alongside an
available minimum no greater than that total. See
[Host Probes samples](../../reference/host-metrics.md#whole-task-typescript-samples)
for the pairing rule. Values are finite and nonnegative, percentages are at
most 100, and counts are exact safe integers. Unknown measurements are null,
not zero. No process details, text or individual samples are filed.

### Python-owned ledger rows

**Python stays the authority for these rows. A Zod file is a hand copy of its Pydantic model, and named tests fail when the two drift.** TypeScript code that reads or rewrites a ledger file validates each row with the copy, so a copy that lists a column differently, or accepts a row the model refuses, would change stored data without a word. A ledger with both a Pydantic model and a copy in `packages/common-contracts` is held by the tests below. The planner ledgers have no Python model, and `pair-verdicts` and `threshold-history` take their columns from a TypeScript declaration ([persistence.md](persistence.md)). TypeScript alone owns the Gardener record row, `collection-prune-row.schema.ts`, the picture-cleanup row, `visual-prunes-row.schema.ts`, the topic-metrics row, `topic-metrics-row.schema.ts`, the topic-tree rows, `topic-tree-cases-row.schema.ts`, `topic-tree-verdicts-row.schema.ts` and `tree-setting-trials-row.schema.ts`, and the retired topic-quality row, `topic-quality-row.schema.ts`, the Pages and Live telemetry run records, `pages-publications-row.schema.ts` and `live-telemetry-runs-row.schema.ts`, and the model-guardrails canary rows, `model-guardrails-canary-run.schema.ts` and `model-guardrails-canary-verdict.schema.ts`; their tests run in the TypeScript gate.

Three ledgers gained their first copy, one file each under `packages/common-contracts/src/schemas/`:

| Ledger | File | Pydantic model and stamp |
| --- | --- | --- |
| `seen` | `seen-row.schema.ts` | `SeenRow`, `2026-08-31` |
| `feed-retirements` | `feed-retirements-row.schema.ts` | `FeedRetirementRow`, `2026-09-17` |
| `counterfactual-scores` | `counterfactual-scores-row.schema.ts` | `CounterfactualScoreRow`, `2026-09-14T11:00` |

Each file exports `<Name>RowSchema`, `<NAME>_ROW_VERSION` and `<Name>RowContract`, which is `{ schemaVersion, schema }`, the shape `LedgerRowContract` in `packages/ledger-file-writer` takes. The copies follow one set of rules:

- **Strict.** An unknown key is refused, as the model refuses it.
- **Same columns.** A Python `int` is `z.int()` and a Python `float` is `z.number()`, so the writer derives int64 and float64 as Python does. Fields sit in the model's order, because that order is the physical column order of the file.
- **Same stamp.** `.meta({ version, changelog })` is copied from the model's stamp and changelog lines, and a copy is never restamped on its own. A row with no `version` takes the current stamp, as the model's base class does.
- **Same rules.** Every vocabulary, pattern, range and cross-field rule of the model is ported. None of the three models renames or drops a retired cell, so none of the copies needs a `z.preprocess`.

The copies that already existed gained the same contract object beside their schema, with no change to the schema or its stamp: `FeedHealthRowContract`, `ItemHealthRowContract`, `EvalRowContract`, `VisualAttemptRowContract`, `HostHardwareRowContract`, `HostFingerprintRowContract` and `PublishedRowContract`. `PublishedRowSchema` is a plain `z.object`, so it strips an unknown key and needs a stamp, where the model refuses the key and supplies the stamp. `StrictPublishedRowSchema` and `StrictPublishedRowContract` copy the model exactly and are the ones for code that rewrites rows; the readers of the loose schema are unchanged.

| Test | What it holds |
| --- | --- |
| `backend/tests/contracts/test_native_typescript_bindings.py` | Every Python-owned raw-and-compact row is bound to the TypeScript contract the writer derives: names, order, logical type, nullability, stamp and unknown-key refusal. The shared case table checks the cross-field rules Pydantic and Zod both apply, and every registered raw-and-compact ledger is named as Python-owned or TypeScript-owned |
| `packages/common-contracts/test/ledger-row-contracts.test.ts` | The same case table, stamp, changelog and field order, checked in TypeScript alone so the TypeScript gate needs no Python. The table is `packages/common-contracts/test/ledger-row-cases.ts`, which the Python test also reads |
| `packages/common-contracts/test/ledger-row-fixtures.test.ts` | The named examples the Python tests record under `tests/fixtures/contracts/`, some under an older stamp, parse through the copies with every cell and their own stamp kept |
| `tools/check-publication/test/python-owned-projection-pins.test.ts` | The hand-written column projections the site gate reads for Python-owned row contracts list the same columns, in the same order, as the TypeScript copies |

Adding a Python-owned ledger to the binding is one row in the named entry
table; a copy with rules of its own also adds a block to
`ledger-row-cases.ts`. A physical column-order difference is declared beside
the entry with its reason, and the test fails both when a new difference
appears and when a declared one is fixed. The projection list in
`python-owned-ledger-projections.ts` stays hand-written, and the Python binding
test derives the expected stored columns directly from the Pydantic model and
`RowIdentity`.

**A flat string list keeps Python's nullable items.** `feed-retirements` keeps `evidence_run_ids` and `evidence_dates` as flat string lists, which Python files with items that may be null. The copy marks both fields with `STORED_ITEMS_NULLABLE_KEY`, so the writer files the same column type as Python and its strict reader reads Python's files; the row itself still refuses a null item.

**The copies are stricter than Pydantic's default mode, and the shared case table holds no case that depends on it.** Pydantic accepts `"5"` for an `int` and `1` for a `bool`; Zod refuses both. Pydantic accepts `NaN` and infinity in a `float` its bounds allow, as `counterfactual-scores` has; `z.number()` refuses them. A Pydantic pattern's `\d` matches any Unicode decimal digit; a copy's matches ASCII digits only. Python 3.14's `datetime.fromisoformat` accepts hour 24 in `recorded_at_utc`, which Python 3.12 and the copy refuse. Rows read back from typed Parquet that an ASCII-spelling producer wrote never reach any of these.

### Planner-owned rows

The current planner family has five strict native payloads:
`DiscoveredArticleRow`, `SelectedArticleRow`, `FeedHealthStateRow` and
`PlanRunRow`, plus `RejectedArticleRow`. A planner file carries the current row schema stamp
once in its metadata, not a repeated row version or generic identity.
`SelectedArticlesArtifact` carries the same declared selected content plus
text, with one stamped header. The exact fields and review IDs are
[the planner reference](../../reference/feed-planner-ledgers.md).

The TypeScript `PlannerFileEnvelope` is distinct from the unchanged generic
Python `FileEnvelope`. TypeScript validates planner footer keys, row schema and
content before reading or writing planner Parquet. Planner files have no
generic `unit_id`, writer identity tree or Git SHA. Python refuses planner rows
at its native ledger boundary; the Gardener packs them with `packPlannerPeriod`
and gets back the written file and the exact deletion paths.

TypeScript tests exercise current rows, nested values, artifacts, private
receipts and stage payloads against their Zod schemas, including required
keys, defaults and vocabularies. Integration tests read real writer output
through daily, monthly, reopened-month and yearly maintenance. Python binding
tests cover only the payloads Python owns.
Contract input bindings use `Contract.json_schema()`, which declares a version
default only when the reader supplies one; nested models use `model_json_schema()`.

Current TypeScript planner batches and ledger rows refuse retired formats.
Discovered articles and feed health use `2026-10-25`; selected articles and
plan runs use `2026-10-26`. Obsolete selected and plan-run `2026-10-25` rows
and selected artifacts refuse explicitly. They are not migrated or given
invented historical provenance. Unknown timing evidence stays null; selection
time remains separate from source provenance. There is no dual writer or
restored audit shape. Finite historical generic-envelope vectors for unrelated
families remain readable. Python has no planner row reader or schema binding;
the shared gardener keeps its generic compact-index records for scheduling.
There is no private fetch journal or saved-request compatibility reader.
Current fetched documents are validated during live handoff.
`RawDocumentFailure` declares the optional failure-only JSONL artifact, not an
execution receipt or ledger. Its [lifetime and delivery boundary](../sources/feed-operator-api.md#failure-only-raw-document-artifact)
keep raw content out of normal responses, logs and selected metadata.

Candidates retain sanitized content and only configured feed facts.
They contain no vertical, desk, lens, entity, carrier or quality payload
tree. Unknown publisher identity remains null. Current selected metadata
records the numeric contributions actually used, not a semantic verdict.

Candidate identity is SHA-256 over validated run ID, source ID, and zero-based
parsed-entry ordinal, separated by newline characters with no final newline.
This is a protocol encoding, not a tunable selection rule. It exists before
article validation and distinguishes two offered entries with the same URL.
Article URL identity uses the existing `deriveUrlKey` function.
Transient exclusions require the deciding stage's reason and measurements;
feed failures have no article identity. Only grouped counts persist in health.
Media MIME types stay in the current parsed offer, not a committed ledger;
an older current offer without them reads as an empty list and still validates.
Current harvest observations also carry optional `ArticleContentEvidence`:
Markdown and linked-label character counts, rounded density, list count,
opening-sample length and nullable marker index. Older observations omit
it rather than inventing clean evidence. Candidates, selected content and the
four committed ledger shapes are unchanged; no persisted stamp or migration
is needed for these memory-only observations. Exclusion details hold the
actual numeric evidence and applied limits until grouped health counts replace
them. Content reasons are article-only and never feed failures.
The sole TypeScript progress schema carries sparse body-free operation
events and UUIDv4 execution correlations. Typed full stage payloads remain
internal; they are not log records or archived event exports.

Named tests in `backend/tests/contracts/`, each proving a specific binding.

| File | What it proves |
| --- | --- |
| `test_frontend_field_set.py` | the hand-written `HostFingerprintRow` names exactly the columns the Pydantic one declares, in the same order, with the same TypeScript type for each. Types are computed from `json_schema()` by a narrow mapper that refuses a node kind it has not met, so a field with an unfamiliar shape fails rather than passes |
| `test_frontend_vocabularies.py` | `SERVER_JOB` and `WATCHED_FLAG` hold exactly their Python enums' members, in order |
| `test_frontend_console_lists.py` | console lists still name what their contracts declare - the eval panel's current column map, the census row's column list in `ledger-rows.ts`, settings vocabulary, historical reason tokens, bandwidth margin, prompt-reuse column grammar and strip routes |
| `test_frontend_index_shapes.py` | the query door's `CompactEntry` and `CompactIndex` copy each field with the contract's type in its order, by the same kind of narrow mapper; `COMPACT_INDEX_STAMP` is `CompactIndex.schema_version()`; `COMPACT_PERIODS` is `Period`; `ENTRY_STATES` is `EntryState`; every ledger the door may query is a `LedgerName`; and `LEDGER_FAULTS` in `slice-shapes.ts` names `LedgerFault`'s members in order |
| `test_chart_evidence_binding.py` | `ChartEvidence` in `frontend/src/lib/chart-evidence.ts` has the shared model's exact fields and numeric/null types; the visual decision, run manifest and public run-day embed the same model, and the existing manifest reader exposes it |
| `test_reasoning_setting.py` | The Pydantic `ReasoningSetting` accepts and refuses the same cases, under the same test names, as `ReasoningSettingSchema` in `packages/common-contracts/test/declare-reasoning-setting.test.ts` |
| `test_summarizer_reasoning.py` | `AppConfig.summarizer_reasoning` accepts and refuses the same cases, under the same test names, as `SummarizerReasoningSchema` in `packages/common-contracts/test/declare-summarizer-reasoning.test.ts`, and both spell the budget refusal in the same words. The module also holds the Python half of the thinking decision: the cross-check in `config.load` and `choose_digest_thinking_close`, with the refusal for `on` against a preset that declares no `thinking_close` spelled as in `services/model-guardrails/test/digest-reasoning.test.ts` |

`test_no_generated_layer.py` refuses the generated trees coming back one file at a time.

### Gardener contracts

The Gardener's config, task declarations, plan and event payloads are Zod contracts in `packages/common-contracts/src/schemas/`: `gardener-config`, `gardener-task`, `gardener-plan`, `gardener-fault`, `gardener-event-vocabulary` and five `gardener-*-events` files, with the closed table of event `type` strings in `src/declare-gardener-event-types.ts`. They are stamped with the day their shape last changed, `2026-12-21`, `2026-12-22` or `2026-12-23`, and read only at the commit that wrote them. An event is a CloudEvents envelope: its `type` comes from that table, its data carries `severity`, and a field with no value is `null`. `period-refused` carries `reason`, the packing maintainer's closed refusal word or null. The shard's last event carries `stale_count` and names at most 20 `stale_paths` (`MAX_STALE_PATHS_NAMED`), so a warning's "and N more" stays true when main changed more paths than the event names. `gardener_shard_over_download_budget` names the three folders a shard over `max_downloaded_mb` downloaded most under. An event is a log line with no persisted copy, so none has a migration. A cross-field rule that reads another config file - overlapping folders, reader floors, the console and picture windows - is not part of a declaration's contract; the loader applies it. What an omitted `lookback` means for each kind and window is `lookbackPeriodsOf` in `src/declare-gardener-lookback.ts`, because a Zod field default cannot see the window.

TypeScript is the authority for the three shapes that outlive a run: `CollectionPruneRow` (`collection-prune-row.schema.ts`, with its stop reasons, recovery notes and fault words in `gardener-fault.schema.ts`), `CorpusSquashCheckpoint` (`corpus-squash-checkpoint.schema.ts`) and `PublicationReceipt` (`publication-receipt.schema.ts`). None has a Pydantic model, and a receipt with no stamp or another stamp is refused. Python keeps copies of two word lists only, a declaration's retention window (`Window` in `idhazh.first_kept_day`) and the ledger-fault words (`LedgerFault`), and `backend/tests/contracts/test_gardener_typescript_bindings.py` holds both to TypeScript.

## What is still hand-written elsewhere

`frontend/src/lib/payload/types.ts` mirrors `DigestDay`, `DigestView`, `SearchIndex` and `VisualData` by hand, and the published reading surface is typed from it. Several of its types narrow the contract on purpose (`DigestViewItem` is a `Pick`, and `markup` is a build-time field that is deliberately not in the shape), so it is a design change to the reading path rather than a rename. **No test binds it to its contracts**, which is the largest hand copy in the repository with nothing holding it in step. The chart view models under `frontend/src/lib/charts/` that share a name with a `machine-panels` definition are the same kind of case.

## Model selection and observation are separate contracts

The [native serving declaration](../../../packages/common-contracts/src/schemas/llama-serving.schema.ts)
accepts a source repository, named weights and companions, and the settings
for loading and calling them. A serving preset does not select a commit, hash,
size, or `declared_for` value. One run records the upstream revision, content
identity and byte count for each declared file in order. The observation
binds the preset and alias but is not input to a later run's model selection.

Digest Plan, Council admission and standalone Summary Eval write their
observed handoff versions. The readers still verify prior versions for
completed work and recovery; a new model launch requires a current
observation. A Council model-free selection remains different from a model
selected but not observed. Neither admits a model launch. Work receipts,
item and performance rows, and prepared-judge startup payloads are unchanged.

The Digest `PipelineInputs` schema and `RunManifest` envelope move to
`2026-12-23`. The additive `inputs.json` field `model_observation` carries the
serving owner's existing `2026-12-22` observation unchanged into the run
record. Absence is historical unknown, not an empty companion list. `model_sha256` still means
the primary weights alone. Published companion references carry the observed
size, revision and tagged content identity, with the flag from the selected
preset. A Git blob identity is not a SHA-256. Legacy pinned references retain
their original fields, and historical inputs are not backfilled.

The `server` block uses native flag spellings; launch controls belong to the
serving owner, not to the preset. The `sampling` block uses request
parameter names. `request_timeout_minutes` is the client's deadline and never
goes on the inference wire. The live request, reply and refusal declarations
are described in the [serving API](../../reference/api-routing.md#current-llama-serving-family).

**The recorded shape keeps the old key.** `ModelRef.inference` is a plain mapping so a `run.json` an earlier run wrote - carrying a weights digest, a decode cap and option names no build declares now - still reads (section 10).

## Why the models, and not the schemas, are the source

A JSON Schema is a good interchange format and a poor authoring format: it cannot express a cross-field invariant readably, it has no place to put a validator, and nobody catches a typo in it at edit time. A Pydantic model is typed at authoring time, carries its invariants as code, and is directly usable by the producer that writes the payload. Generating downward from it means the validation the backend enforces and the types the frontend trusts cannot disagree.

The same reason applies to the planner's Zod event model: its TypeScript
producer and consumers use that model directly, not a generated file.

## What checks each config file

`tools/check-config` is the config check CI runs
([how to run it](../../how-to/run-the-gates.md#the-config-check)). It holds
every file under `config/` to a contract and names the files it holds. It never
walks `config/`, so a file that no check names is refused only when a change adds
or edits it.

Where a TypeScript service reads a file, the check parses it with that
service's own schema; `packages/common-contracts/src/schemas/config-files/`
declares the rest. Rules that span files sit in `tools/check-config/src/checks/`.
Rules that tie config to site code (console fallbacks, the encoder files and
token cap, the explorer examples) are site logic tests. The check holds
committed files, so it refuses a retired key instead of migrating it.

Python's loader (`idhazh.config`) and its contracts stay, because the encoder
study imports them. A knob added to a file the loader reads is therefore
declared twice, in the Zod schema the check uses and in the Pydantic model, and
no test binds the two.

| Files under `config/` | Held to |
| --- | --- |
| `idhazh.json`, `appearance.json` | `config-files/app-config`, `config-files/appearance-config`, and the rules between them, the selected preset and the files they name |
| `sources.json`, `taxonomy.json`, `watchlist.json` | `config-files/sources-catalog`, the text-analysis caller's taxonomy schema, `config-files/watchlist` |
| `ledgers.json` | the ledger catalog contract in `packages/common-contracts` |
| `models/`, by name | `schemas/llama-serving`, or `services/serve-litert` for the LiteRT presets |
| `gardener/config/idhazh_gardener.json`, each task it names, `gardener-service.json` | the Gardener's own loader |
| `llm_council.json`, `llm_council_job_timeouts.json`, `council-worker-routing.json` | `tools/council-caller` |
| `judges/`, `model-guardrails-canaries.json`, `canaries/model-guardrails/` (the manifest and each case's RSS and article files) | the judge and guardrail services |
| `cluster-stories/`, `data-delivery.json`, `data-delivery-service.json`, `push-retry.json`, `digest-publisher*.json`, `digest-review.json`, `curious-chat/settings.json`, `feed-ingest-plan*.json`, `corpus-harvester/`, `hono-server.json`, `host-*.json`, `label-items.json`, `live-telemetry.json`, `llama-serving.json`, `serve-litert.json`, `pages-publication.json`, `persist-state.json`, `pipeline-tests.json`, `run-log.json`, `store-graph.json`, `store-vectors.json`, `top-stories.json` | each service's own settings schema |
| `text-analysis/`, `text-encoder/`, `track-topics.json`, `topic-quality.json`, `topic-metrics.json` | the text-analysis caller, text encoder and track topics services; `topic-metrics.json` by `config-files/topic-metrics` |
| `summary-generator/`, `summary-evals/`, `small-model-tests.json`, `article-illustrator/` | their callers' loaders |
| `story-dataset.json`, `encoder-comparison.json`, `test-marks.json`, `canary.json` | `config-files/` schemas |
| `prompts/`, by name | present and not empty |
| `console/*.json` | valid JSON here; the site's logic tests and build hold their shape |

## Layout

| Path | Holds |
| --- | --- |
| `backend/idhazh/contracts/base.py` | The shared string types, the canonical serializer, and the two base models: `Model` for a nested shape and `Contract` for a top-level persisted document. `Contract` owns the `version` date-stamp, the `changelog` tuple, the invariant that `version` equals the newest changelog entry, the stable stem, and `json_schema()`. |
| `backend/idhazh/contracts/__init__.py` | `CONTRACTS`, the registry of Python-owned top-level persisted documents. What a check over those models iterates. |
| `packages/common-contracts/src/schemas/event.schema.ts` | The planner-only event contract, its native validation, version and changelog metadata. |
| `backend/idhazh/contracts/<name>.py` | One module per persisted shape. |
| `frontend/src/lib/console/machine/host-types.ts` | The hand copy of `HostFingerprintRow`, `ServerJob` and `WatchedFlag`, and the arrays the vocabulary tests bind. |
| `frontend/src/lib/server/ledger-rows.ts` | `ITEM_HEALTH_COLUMNS`, the column names of `ItemHealthRow` a console route asks the door for. |
| `frontend/src/lib/data/compact-index.ts` | The hand copy of `CompactEntry` and `CompactIndex`, the entry states, and the stamp the query door reads. |
| `frontend/src/lib/data/live-index.ts` | The hand copy of the TypeScript `LiveIndexSchema` shapes, and the stamp the Data explorer live overlay reads. |
| `frontend/src/lib/console/band.ts` | The hand copy of `RouteId` and `ROUTE_IDS`, the routes the console strip draws, in the order the band producer writes them. |
| `frontend/src/lib/payload/types.ts` | The published payload's TypeScript shapes, mirroring `DigestDay`. Hand-written, and bound by nothing. |

The shapes, and where each one lives once written:

| Model | Schema | Persisted as |
| --- | --- | --- |
| `AppConfig` | `app-config` | `config/idhazh.json` |
| `AppearanceConfig` | `appearance-config` | `config/appearance.json` |
| `Sources` | `sources` | `config/sources.json` |
| `Taxonomy` | `taxonomy` | `config/taxonomy.json` |
| `Watchlist` | `watchlist` | `config/watchlist.json` |
| `Article` | `article` | one file per item under the run directory |
| `Summary` | `summary` | one file per item under the run directory |
| `VisualDecision` | `visual-decision` | one file per item under the run directory |
| `VisualPlan` | `visual-plan` | not persisted yet - the shape lands ahead of its producers (Guardrail #3), and what a plan may not carry is as much of it as what it holds ([../publishing/what-a-visual-plan-may-say-and-what-happens-to-one-that-is-refused.md](../publishing/what-a-visual-plan-may-say-and-what-happens-to-one-that-is-refused.md)) |
| `ElementTable` | `element-table` | not persisted yet - the shape lands ahead of its producers (Guardrail #3), and where an article's elements are written is settled by the row that writes them |
| `EvalRow` | `eval-row` | one row of `state/raw/summary-quality-evals/<YYYY>/<MM>/<DD>/`, in the raw file its writer files through the ledger door, packed later under `state/compact/summary-quality-evals/` |
| `SeenRow` | `seen-row` | one row of `state/raw/seen/<YYYY>/<MM>/<DD>/`, in a raw file already filed through the ledger door and packed later under `state/compact/seen/`; no job files a new one |
| `PublishedRow` | `published-row` | one row of `state/raw/published/<YYYY>/<MM>/<DD>/`, in the raw file the assemble job files through the ledger door, packed later under `state/compact/published/` |
| `FeedHealthRow` | `feed-health-row` | one row of `state/raw/feed-health/<YYYY>/<MM>/<DD>/`, in a raw file already filed through the ledger door and packed later under `state/compact/feed-health/`; no job files a new one |
| `FeedRetirementRow` | `feed-retirement-row` | one row of `state/raw/feed-retirements/<YYYY>/<MM>/<DD>/`, in a raw file filed through the ledger door under the day the address was retired and packed later under `state/compact/feed-retirements/`; no job files a new one |
| `ItemHealthRow` | `item-health-row` | one row of `state/raw/item-health/<YYYY>/<MM>/<DD>/`, in the raw file its writer files through the ledger door, packed later under `state/compact/item-health/` |
| `DayMetrics` | `day-metrics` | `state/day-metrics/<YYYY>/<MM>/<DD>.json`, one whole document per published day, rewritten when that day is corrected |
| `SimilarityHoldoutPair` | `similarity-holdout-pair` | one row under `state/raw/content-similarity-judge/holdout-pairs/<YYYY>/<MM>/<DD>/`, filed by a person's harvest through the ledger door under the day it was marked and packed under `state/compact/content-similarity-judge/holdout-pairs/` - two addresses, two headlines, and whether they are one story |
| `CouncilRunRecord` | `council-run-record` | one row of `state/raw/council-run-records/<YYYY>/<MM>/<DD>/`, later packed under `state/compact/council-run-records/` - which council step ran for one tenant, how it ended, how long it took, and what it cost. A missing part row against `work_part_count` shows a part that did not report |
| `SimilarityRunnerRowSchema` (TypeScript) | `story-similarity-runner-report` | one CSV file a judging runner ships in its upload to the collecting job - what that part of the night, `work_part_index`, dealt, validly read, agreed and lost, its two rates and its clocks, and the answers it got on the known-answer pairs it judged (`canary_answers`), which are in none of the counts or clocks. The collecting job reads the runners' reports to build the night's threshold-history row, and nothing files one |
| `SimilarityPairRowSchema` (TypeScript) | `story-similarity-pair-verdict` | one row of `state/raw/content-similarity-judge/pair-verdicts/<YYYY>/<MM>/<DD>/`, in the raw file the ledger door files under the judged date, packed later under `state/compact/content-similarity-judge/pair-verdicts/` - one pair put to the judge, what it scored, the draw slice that held it, the sampling chance that follows, the two thresholds in force, and what the judge said in both orders; its part is `work_part_index`. The same shape holds the night's draw before a judging unit reads it. TypeScript Similarity settlement files it |
| `ScorePoolSchema` (TypeScript) | `story-similarity-score-pool` | Council preparation files the cluster API's histogram beside the draw. The preparation receipt carries it to settlement for the same digest date, run and attempt. |
| `DrawSamplingSchema` (TypeScript) | `story-similarity-draw-sampling` | Required `.draw-sampling.json` beside a ready merge-floor draw; absent on legacy draws. Settlement verifies the receipt, original rows and exact attempt before saving it in `threshold-history`. |
| `JudgeFeedback` (TypeScript) | `story-similarity-judge-feedback` | Nullable canonical JSON in `threshold-history`, for reconstructing saved Judge proposals and later checks. Assembly does not read it. |
| `SimilarityThresholdStoredRowSchema` (TypeScript) | `story-similarity-threshold-history-row` | one row of `state/raw/content-similarity-judge/threshold-history/<YYYY>/<MM>/<DD>/`, in the raw file the ledger door files under the judged date, packed later under `state/compact/content-similarity-judge/threshold-history/` - one run's reading of both thresholds: for each, the evidence read, the fitted curve, the estimate, the gap and the reason it held, and then the night's counts and rates. It describes a whole run and names no part. TypeScript Similarity settlement files it |
| `RunManifest` | `run-manifest` | `.../<DD>/run.json`, append-only per date |
| `DigestDay` | `digest-day` | `.../<DD>/digest.json` and each `run-<N>.json` |
| `SearchIndex` | `search-index` | `frontend/public/assist/index/<YYYY-MM>.json`, with its vectors in a sibling `.bin` |
| `ArticleCorpusRow` | `article-corpus-row` | one line of a manifest-named `<dataset_root>/active/<sha256>.jsonl` part |
| `ArticleCorpusSnapshot` | `article-corpus-snapshot` | `<dataset_root>/corpus.meta.json` |
| `CorpusSquashCheckpointSchema` (TypeScript) | `corpus-squash-checkpoint` | `<dataset_root>/corpus-squash.meta.json` |
| `LiveIndexSchema` (TypeScript) | `live-index` | `state/live/index.json` on the ephemeral `live-telemetry` orphan branch, listing settled daily Parquet files strictly after each ledger's compact coverage ([../publishing/live-telemetry.md](../publishing/live-telemetry.md)) |

`state/` holds row-ledger contracts and whole-document contracts. Which ledgers a later run reads back, and what each answers, is [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md).

`DayMetrics` is a document rather than a row: it is a whole-day fact, not a per-row one. A run writes one `state/day-metrics/<YYYY>/<MM>/<DD>.json` per published day - the day's counts and sums stored directly, and each median, distinct count or ranked list stored as the day's own value plus whatever lets a reader combine days in a defined way, because a percentile cannot be re-added into a window's percentile. It nests by year and month to mirror the published digest-day layout, and it is never a running total: a correction rewrites the whole record for that day. The console reads it back instead of walking every score, item-health, feed-health and published-day row for a figure that never changes once the day is frozen (Guardrail #12). It was authored as a contract in row 21 of the constant-cost-reads plan (#486), written by the producer in row 22 (#489), and read by the console reducers in rows 23 and 24 (#500, #501).

### A new row ledger ships with its header, not with its first run

The shared publisher stages only confirmed completed files, never a directory.
An absent raw folder is not an operation or an error. A failed producer's
completed output is kept separately from its failure status, so one missing
ledger cannot suppress another completed ledger. No header-only state ledger
is needed. `PublicationReceipt`, version `2026-10-09`, is the simple invocation
evidence contract: existing `WriterIdentity` and `writes: relative-path -> SHA256`.
Its fixture roundtrips canonically with LF. It grants no permissions and is not
a committed publication/audit ledger.

TypeScript `safe_persist_data` requests are in-process inputs, not saved
receipts. They name completed source and target paths with separate permissions
and no expected file checksum. Native ledger digests and Git object identities
remain unchanged; [delivery](../publishing/committing.md) owns the handoff.

That is not "pre-creating an empty module for later" (`CLAUDE.md` section 9). The file is the ledger, and its header is the contract's own column list; what is being avoided is a failure mode in the step that commits it.

`state/content-similarity-judge/holdout-pairs.csv` was committed as a header on 2026-09-18 and held marks from 2026-09-19, so a fresh clone got the marks rather than an empty file. Each harvest now files its marks through the ledger door under the day they were made, and the earlier marks were copied onto the door before the file was retired.

### The retired public row contracts

The telemetry and run-timeline public row contracts and producers are gone.
Their native item-health source remains unchanged. Native query declarations
name each panel's columns; no public monthly copy is needed.

The console band's `months` field is also retired. Its same-day version stamp
and changelog record the removal. Before validation, an older band's dictionary
is copied without that one field; every other unknown key still fails. Keep
this migration only while a committed band still carries `months`.

### Short-lived evidence and committed corpus have different compatibility rules

`EvidenceItem` is short-lived workflow evidence whose shape changes require a
fresh run. Clean article rows and snapshots are committed contracts:
incompatible changes require a read-side migration. The retired Python
training format is not an accepted article format. History cadence belongs
only to `CorpusSquashCheckpoint`, whose UTC `last_run` the Gardener's due check
reads (`services/gardener/src/get-corpus-squash-due.ts`). The check refuses a
missing key or invalid date instead of guessing that cleanup is due.

### A shard-grain fact is its own contract, not a field on the run manifest

`HostFingerprintRow` could have been a list on `RunRecord`, and four things say it should not be. **Grain**: a manifest run record is one run and a host record is one job, so the manifest would grow a variable-length list keyed by something it does not otherwise carry. **Producer**: the manifest is written by `assemble`, in another job hours later, so the numbers would have to travel inside the `items-*` artifact - which expires and is never committed, and a cancelled shard's readings are the ones most worth having. **Audience**: `run.json` is a published payload a reader's browser fetches, and this is measurement evidence, which belongs under `state/` where nothing is served. **Timing**: a concurrent branch was also opening `RunManifest`, and two branches stamping one contract's changelog on the same date raise `TypeError` at import.

**Historical model readings remain readable.** `readConsoleBandHostEvidence` in
`backend/digest-publication/src/read-console-band-host-evidence.ts` and the
Data explorer example `Prompt throughput by machine kind` read the legacy prompt pair
(`server_prompt_tokens`, `server_prompt_seconds`) only from an older host record
that carried it, and only when no serving row matches that host, run and
attempt. New serving observations come from the server's own `GET /metrics`
body, decoded by `readNativeServingCounters` in
`services/llama-serving/src/read-native-model.ts` and recorded as
`task-performance` rows.

What would overturn it: a published surface that needs the raw readings, which would make them a published payload; or a run that stops being sharded, which would make job grain and run grain the same thing and the manifest the cheaper home.

### A ledger partitions only when its read carries a window

Some `state/` ledgers are one file and some are a directory of shards. The rule
is one question: **does the read that consumes this ledger carry a time
window?** The grain follows what the reader asks for - a month for the ledgers
whose windows are measured in months, a day for the published ledger, which
mirrors the digest tree its rows are derived from.

| Ledger | Layout | The question it answers | Windowed on read |
| --- | --- | --- | --- |
| `state/raw/seen/` and `state/compact/seen/` | a raw file per write by day, packed into day, month and year files | when did the plan first see this address? | no run reads it. `collect.seen_window_days` is the fewest days its compaction may keep, and the number of days of it that the assemble step stages as input ([state-ledgers.md](state-ledgers.md#what-each-ledger-answers)); the gardener loader refuses a compaction that keeps fewer ([the loader's refusals](../../concepts/config/idhazh-gardener.md#what-the-loader-refuses)) |
| `state/raw/feed-health/` and `state/compact/feed-health/` | a raw file per write by day, packed into day and month files | is this source still working? | yes - the console band reads a window of the newest days and opens only those |
| `state/raw/item-health/` and `state/compact/item-health/` | a raw file per write by day, packed into day and month files | what did every planned item do? | yes - the console pans a window (`default_window_days` 14), and the read opens only the days it names |
| `state/raw/published/` and `state/compact/published/` | a raw file per write by day, packed into day, month and year files | have we already published this? | yes, `collect.published_window_days` - committed at 730, or two years, so the planner opens only the days it names |
| `state/raw/summary-quality-evals/` and `state/compact/summary-quality-evals/` | a raw file per write by day, packed into day and month files | how did every scored item do? | no - filed by **day** since 2026-09-13 and through the ledger door since it moved; every row is kept for ever and nothing summarises a month ([persistence.md](persistence.md#the-ledgers-on-the-door)) |
| `state/raw/feed-retirements/` | a raw file per write by day, packed into day, month and year files | is this address gone for good? | no - a retirement is permanent for one endpoint, so a reader opens the whole ledger |
| `state/day-metrics/` | day files | what did one published day do, in totals? | it is addressed by day: the site opens the dates a page names and walks nothing |
| `state/raw/visual-prunes/` | a file per writer, by day | is the picture backlog shrinking? | no, and the layout saves this read nothing - see below |
| `state/raw/content-similarity-judge/holdout-pairs/` and `state/compact/content-similarity-judge/holdout-pairs/` | a raw file per harvest by the day the marks were made, packed into day, month and year files | how were the saved pairs labelled? | `similarity.holdout_reach_days` is a retention floor; Data explorer chooses its own bounded read |
| `state/raw/content-similarity-judge/pair-verdicts/` and `state/compact/content-similarity-judge/pair-verdicts/` | a raw file per write by day, packed into day, month and year files | what did the judge say about each pair the draw took, and how likely was the draw to take it? | yes - a reader names the days it wants, and `openCouncilLedgerReader` opens only those |
| `state/raw/content-similarity-judge/threshold-history/` and `state/compact/content-similarity-judge/threshold-history/` | a raw file per write by day, packed into day, month and year files | where did the two thresholds stand each night, and why did they move or hold? | yes - a reader names the nights it wants, and `openCouncilLedgerReader` opens only those |

A window turns a partition into a skipped file open. `day_partition.days_in_window`
names both ends of a day cover, so a windowed read opens the days it names and no
others. It is exact where the month rule it replaced was generous: a 90-day cover
opens 91 days and reads 90 days of rows, where four month shards could hold up to
120 days of them.

**No ledger is read by month any more.** How many month files a day-counted
window can open still sizes the month-counted windows.

**Native write grain and read grain may differ.** Item health files each
write by day; compact indexes select the packed files for a window. Its former
monthly public telemetry mirror is retired. The native rules remain in
[../../concepts/partitions.md](../../concepts/partitions.md#a-ledger-and-its-mirror-may-file-at-different-grains).

For a whole-history scan, time sharding is a cost with no matching read saving.
The scan has to read every row, so every shard gets opened anyway - the same
bytes through more file handles, plus a directory listing and a stem loop that a
single `open` does not need. Splitting a file you always read whole makes it
slower, not faster.

Two consequences worth stating so nobody re-derives them:

- **Adding a window to an unsharded ledger buys nothing on its own.** Filtering
 rows after reading them saves no I/O. A window is only a saving once it can
 decide which files to skip, so the window and the shard land together or
 neither does.
- **A monthly shard is not the only shard period available.** A ledger whose
 month file grows past what a reader should download moves to a shorter period
 rather than losing rows - `state/item-health/` did exactly that on 2026-09-13,
 from `<YYYY-MM>.csv` to `<YYYY>/<MM>/<DD>.csv`. Its readers asked for days, not
 files, so the period was a layout change and not a contract change; see
 [../sources/item-health.md](../sources/item-health.md).

**A ledger read in full gains nothing from sharding, and the burden is
on a change that shards one.** That read opens every file anyway, so a partition
costs a directory walk a single `open` does not need.

`state/raw/feed-retirements/` is read in full and files by day anyway, as
`state/raw/visual-prunes/` does below: the ledger door gives every writer a file
of its own under the day it covers ([persistence.md](persistence.md)), which buys
one writer per file and no merge driver. Its read grows with the retirements
rather than with the archive, as required by
[../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12.

**A collection can file by day for a reason that is not the read**, and
`state/raw/visual-prunes/` is the worked case: its question is the whole series,
so the layout buys the read nothing at all. What it buys is a file per writer
and a removal - two runs never share a file, and taking a day back off the
record is one `rm` of that day's folder rather than an edit inside a shared
file, which an append-only ledger cannot express.

**What a shard obliges its writer to do is a separate rule, and it is defined
once.** A closed month is rewritten only when a correction targets it; every
other run touches the current partition alone. That rule, the closed rule for
each partitioned collection above, and what the pattern does with a correction, a
deletion, a late arrival and a row whose date changes are in
[../../concepts/partitions.md](../../concepts/partitions.md).

**What a growing collection obliges its reader to declare is a third rule, and it
is also defined once.** A window is one of three shapes a cover can take, and the
column above is only ever true of the reads whose question has a time bound in
it. Which reads carry which shape, why `-1` is a declaration rather than an
omission, and how to keep the read input fixed, are covered by
[../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12.

Authority: Carmack (cache and shard economics), 2026-08-25.

Every row ledger files through the ledger door, where each file records the shape it was written under, so no writer compares a committed header before it writes.

### Narrowing a row ledger declares the field it dropped

A door file keeps the shape it was written under, and nothing re-files it. So a field deleted from a row contract is still a column in every file written before the change, and `extra="forbid"` would refuse every one of those rows. **A narrowing therefore declares the field it dropped**, in a frozen set on the row itself named `DROPPED_CELLS`, and the row's before-validator drops those keys from every payload it reads. `ItemHealthRow` and `EvalRow` each declare one. A field renamed rather than dropped is read under its new name through a map beside it (`RENAMED_CELLS` on `EvalRow`) in the same before-validator, and only when the new name is absent.

The module-level `DROPPED_CELLS` set in `eval_row.py` names the retired
`coherence` cell for both sealed JSON and ledger reads. `DayMetrics` drops the
matching historical instrument through the same named-cell set. New rows and
days omit both; archived files are not rewritten.

A row keeps the `version` it was written with. The base contract accepts an older stamp on purpose, so a later read-side migration has something to branch on; restamping every row would erase the only marker of which rows predate the change.

### Widening a row ledger writes an empty cell, never a value invented today

A new field is nullable, and every row written before it reads that field as absent. Zero, or a value recomputed today, would claim the older run measured something it never looked at - and for a digest that is worse than silence, because the whole point of a digest is that somebody can check it. A door file written before the field existed has no such column, so a widening rewrites no committed file, and a row from an older file reads the new field as absent.

`backend/idhazh/contracts/` **must not import any other subpackage** of `backend/idhazh/`. Contracts are the bottom of the dependency graph; everything else depends on them (`CLAUDE.md` section 4). A contract that imports a stage is a contract that cannot be loaded by a test of that stage.

## Every contract carries version and changelog

Inherited from the base model. `CLAUDE.md` section 10 sets the version stamp and breaking-change rules; this page sets the changelog format:

- New `version` and changelog stamps are **date-only** (`YYYY-MM-DD`), never an integer, epoch or time-bearing release stamp. Changes on the same UTC day share one entry; amend that entry rather than invent a second version or a future date. The stamp says when the shape last moved. Retained legacy stamps remain readable under their existing compatibility rules.
- `changelog` is newest-first, each entry `{ version, change, why }`. `change` says what moved: a field added, removed or retyped, or a meaning shifted. `why` says what the change was for. A `changelog` entry that only restates the field name tells a later reader nothing they could not read off the diff.
- The base model requires distinct changelog versions in newest-first order. A computed schema's `version` is its first changelog entry. Compatible retained payloads keep their recorded older version; readers do not relabel them as the current shape.

### One line, five entries, and git holds the rest

`backend/tests/contracts/test_changelog_shape.py` is the gate.

**One line per field.** `change` and `why` are each a single sentence on a single source line. A string long enough to wrap is over budget, which is the whole mechanism: the line length is the editor, and it is the same 100 columns ruff already enforces.

**Five entries at most** - the four newest changes, then one pointer entry saying the rest is in git. The pointer carries the oldest stamp the contract still names, so it also marks how far back the retained history reaches. A contract that has never had five changes carries no pointer; there is nothing to point at.

**What may not appear in an entry**: a measurement, a hardware line, a date inside the prose, an incident, a plan row, a person's or persona's name, or who decided it. A reading belongs in the instrument log (`CLAUDE.md` Guardrail #10) and a rationale belongs in the living doc it impacts (Guardrail #4). The entry names what moved, not the argument that moved it.

**The line is the test.** An entry that will not fit one line is asking a question rather than failing a limit: is the reason worth a `## Design rationale` section on the page that owns the subsystem? If yes, write it there and leave one line here pointing at the page. If no, it was never worth keeping. Those are the only two answers - a wrapped entry is neither.

**Old entries are deleted, not archived.** Every entry is copied verbatim into the schema a contract computes, so an unbounded changelog is a list nobody reads carried by every reader that asks for the shape. Git already holds every word, so a fifth entry pointing a reader at the file's history costs one line and loses nothing. A commit hash is not the pointer: hashes do not survive the scheduled history prune (`CLAUDE.md` section 7), and a hash that no longer resolves is worse than no pointer at all.

**Dropping an entry does not stamp a new `version`.** The stamp answers how old the *shape* is, and deleting history moves no field, no type, no default and no validator - a payload that validated before the trim validates after it. A version bump here would announce a shape change that did not happen. Trimming is the one edit to a contract module that is exempt.

**Moving where rows live stamps nothing either.** A change of address or file format that moves no field - a ledger moving onto the ledger door, say - takes no changelog entry and no version stamp: where rows live is `config/ledgers.json`'s fact, and its git history dates the move. The door writes the stamp into every file and refuses a file stamped newer than the build that reads it, so a stamp that moved with no field moving would tell that reader something false.

Additive change: add the newest entry or amend the existing same-day entry, stamp the current UTC date, and drop the oldest if that takes the list past five - older payloads still validate. Breaking change: update the entry and stamp, **and write the read-side migration in the same commit.** A payload written by yesterday's run that today's build cannot read is a release blocker.

A document that arrives without a `version` is stamped with the current one on read, so the schema marks the field optional-with-a-default rather than required. Everything this project writes emits it explicitly; the tolerance exists for a hand-edited config file, not as a licence to omit it.

### A published key can be frozen while its Python name moves

A field name in Pydantic is the JSON key by default, so a rename that looks like tidying is a breaking change to a published payload. Where the payload is published and the rename buys only a better word, the honest split is to move the Python name and pin the key with `Field(alias=...)`, plus `serialize_by_alias` and `validate_by_name` on that model. The model then reads and writes the key it always wrote, the generated schema still names the key, and no committed payload is migrated.

`RunRecord` is the one model doing this, since 2026-09-05. `items_decided` writes `items_routed` and `decision_ms` writes `route_ms`, because `run.json` is published and `frontend/src/lib/payload` reads both keys by name at build time. `ModelRole.VISUAL_PLANNER` is the same trade with no alias needed: an enum member is a Python name and its `"route"` value is the wire.

Two conditions, and both have to hold. **The rename must buy a word and nothing else** - an alias that also changes a type or a meaning is a breaking change wearing a rename's clothes. And **the alias must be pinned on the model that owns the key**, not by flipping `by_alias` in the shared serializer: no other contract declares an alias, so a global flag would be a no-op today and a silent key move the first time somebody adds one for an unrelated reason.

What it costs: the Python name and the committed key now disagree, so a grep for the key finds the wire and not the code. That is the price of not migrating 15 published days, and the alias sits on the field where a reader of the model meets it.

## One word per thing, in every identifier - and plain sentences everywhere else

The section above rules on *when* a name may move. This one rules on *which word* it moves to.

**The project's word for a thing is used verbatim in every identifier for that thing.** That binds a module filename, a class, a function, an enum member, a contract field, a schema stem, a telemetry value, a config key, a CLI verb and a prompt filename. Casing follows the language - `VisualPlan` in Python, `visual_state` in a payload key, `visualState` in TypeScript - and the word does not change between them.

**Prose is not bound, and trying to bind it makes the writing worse.** A sentence in a doc, a plan-doc, a commit message or a code comment uses the plain register (`CLAUDE.md` section 0b). "the validator", "the planner", "what the stage spent" are correct English and correct here. A decision record that writes `Visual Plan` in every sentence reads like a specification, and this project does not write specifications.

Two more clauses, and each one has already cost a day:

- **A model's size, vendor or revision never appears in an identifier for a role or knob.** `summarizer` names the role. The `models_file` pointer chooses a [preset](../../concepts/config/model-file.md); serving code does not branch on its filename.
- **A word that is wrong is renamed early, not when it is convenient.** `route` named a dispatch decision and the stage makes a planning decision. It reached a module, a contract, a schema stem, two config keys, a workflow job, an enum member, two TypeScript fields and about two hundred sentences before anybody paid it off. Every plan written against the wrong word writes more of it, so the bill grows with the calendar and never with the difficulty.

One name in this repository does not take the word a glossary would give it, recorded here so it is not argued twice. **`density_floor`** was chosen over the more formal term outright.

**A definition that turns out to be false does not stop the term binding.** `Ledger` is defined as "never edited in place" and the corpus window rewrites at its edge. The word is still the identifier; the narrowed definition on the page that owns it governs what it means. Narrow the definition there rather than minting a second word.

## One serialization, so a round-trip is byte-identical

Every persisted payload is written by one function: **sorted keys, two-space indent, ASCII-escaped, one trailing newline, LF.** Three things fall out of that, and all three are load-bearing:

- A payload that is read and re-written is byte-identical, so a re-run that changed nothing produces an empty diff.
- A diff shows a **changed value** rather than a reshuffled dict, which is what makes reviewing a committed payload possible at all.
- A serializer's bytes can be checked against a hand-written expectation, so a changed separator, escape or newline fails in the function that owns it. A fixture's round trip compares the values it carries, not its whitespace.

**One payload takes the indent out, and only the indent.** `SearchIndex` serializes through `compact_json`, which is the same function with `separators` closed up: still sorted keys, still ASCII-escaped, still one trailing newline, so all three properties above still hold. It is the one payload a reader downloads whole with entries counted in thousands, and the indent roughly doubles it for whitespace nobody reads. Every other payload keeps the indent, because being able to review a committed diff by eye is worth more than its bytes.

**Record lists move where the newlines go, and only that.** `Sources`, `Taxonomy` and `Watchlist` serialize through `records_json`: sorted keys, two-space indent, ASCII-escaped, one trailing newline, all as above, with one rule added - **a list of objects is written one object a line.** All three are curated by a person rather than written by a program, and a record's fields mean nothing apart: an id without its vertical, a tier without its title, a word without the sentence the model reads it by. At a field a line, the 215 feeds in `config/sources.json` were 2,391 lines and the 24 words in `config/taxonomy.json` were 359, so comparing two records meant scrolling past everything they agree on and adding one was a twelve-line diff. At a record a line they are 226 and 33, the whole record is in view, and the diff is one line per record changed. A taxonomy record is the widest thing here, because a lens carries its definition sentence and up to nineteen keywords: six lines run past 400 characters and the longest is 535. That is the price of holding a word and the terms it matches on one line, and it is the right trade - the terms are what the word IS.

`CompactIndex` uses the same helper for every ledger's daily, monthly and yearly index. A file entry's covered period, row count, byte size and optional digest stay on one line. Each coverage record gets its own line, and default file metadata is omitted. Both compaction and pruning use the same serializer and write stamp.

The helper also accepts explicitly selected record-list keys. `DigestDay` puts
stories, leads, run references and verticals on one line each. `RunManifest`
keeps runs and model settings expanded, and puts configuration digests and
vertical counts on one line each. `DayMetrics` keeps state day files expanded,
and puts sources, instruments and stage timings on one line each,
including each instrument's nested statistics. Other fields stay expanded.
Existing helper callers keep their layout. These producers preserve fields, values and stamps;
older layouts load normally and take the new layout when rewritten.

The retired public run-days encoder is gone; native manifest layout is unchanged.
`SourceHealthViewSchema`'s writer puts each source, including its nested history,
on one line. `ConsoleBand` puts routes and runs on one line each.
`PublicationInventory` puts file entries and changelog records on one line
each. `VisualData` puts chart marks on one line each and keeps the encoding
expanded. These producer layouts change no fields, values or version stamps.

`DigestRunFragment` puts each story and topic planning record on one line.
Run metadata, failed-item ids and embeddings keep their expanded layout.
The assemble stage uses this contract's writer for every new fragment.
Existing fragments remain readable and are not rewritten in bulk.

**The writer's layout is held by tests; a curator's own whitespace is not.** Every layout parses to the same payload, so a hand edit that reflows one record across ten lines is accepted and reads the same. `backend/tests/contracts/test_json_serialization.py` holds each serializer's bytes against hand-written expectations. `backend/tests/contracts/test_record_layouts.py` holds which writer a contract selects and which record lists it puts on one line, including the three curated registries. `backend/tests/contracts/test_curated_registries.py` holds that a hand-edited registry has exactly the keys and values its contract writes, so a field is spelled out even when it holds its default.
Separate controlled examples under `tests/fixtures/curated-registries/` prove
native reader/writer preservation of populated values, list order and default
handling; they do not relax the explicit-field rule for curated files.

Historical reader tests spell old column names independently of the production
rename and removal tables. Removing a migration must fail the same collected
case, not remove its input or case. Historical taxonomy checks preserve all
recorded keys and values, add no registry fields, and require the next write
to remain identical without pinning the old file's whitespace.

Timestamps are pinned as text - UTC, second precision, `Z` - rather than as a date type, for the same reason: one spelling, no offset ambiguity, and no serializer whose formatting can drift underneath a committed file.

## A derived value is rebuilt on read, never trusted

Where a field is a function of other fields on the same payload, the model recomputes it during validation and rejects a payload whose stored value disagrees:

- `url_key` is the sha256 of `canonical_url`. It is item identity for dedupe and skip, it is a **field and never a path segment**, and a payload that carries someone else's key does not load.
- `hhem_delta` is `hhem - hhem_full`. The truncation signal cannot be silently wrong.
- `output_digest` is the sha256 of the summary and the title - the published words only, so a re-run that produced the same text in a different wall-clock does not read as drift. Key points were in that payload until 2026-09-24, so a digest taken before then cannot recompute; the one place that recomputes against committed data is the corpus join, which stops matching rather than failing.
- `pipeline_fingerprint` was the sha256 of the `PipelineInputs` model's own serialization. Nothing has written it since 2026-09-12, and on 2026-09-13 it was removed from every shape except `EvalRow`, which keeps it because the console still reads that column for days committed before the cutover. The same inputs are recorded by name on the run record. See [determinism.md](determinism.md).
- On the judge's `pair-verdicts` and `threshold-history` rows, the cells that follow from their own row are recomputed. A pair's `similarity_score` is its cosine at the row's `cosine_weight` (1.0 outright for a shared headline), and its `sampling_chance` is its slice's usable pairs over its available pairs. On a night's row, `gap` is `estimate` minus `threshold_before`, and `disagreement_rate` is the share of valid pairs that disagreed. Each is checked within one millionth, so a writer rounds none of them below six decimal places.

The alternative - trusting the stored value - makes a stale derived field indistinguishable from a correct one, and the mismatch surfaces months later as a dedupe that quietly stopped working.

## Cross-field invariants are why these are models and not schemas

The shapes carry rules a JSON Schema cannot express, and each one is a defect class that would otherwise be found in production:

- An `ok` article carries title and text; a failed one records why. One field cannot mean both.
- `truncated` and `truncated_at_tokens` are set together.
- A visual decided to `none` carries no spec, and only a rendered visual carries an asset path.
- A retired vertical, lens, feed or entity carries its retirement date - the tombstone that keeps old payloads valid.
- The lens and event vocabularies must be labelled exactly once each, so adding an enum member without a display name fails at load.
- A run manifest's two runs never share an ordinal, and its counts reconcile. The numbers may skip: runs land in parallel, so no writer can know what the next one is.
- **In a day payload, `introduced_by_run` may never decrease down the item list.** A later run appends; it never reorders what a reader already read. That is the published-layout rule made mechanical rather than trusted to the assemble stage.
- **A revised item names the run that rewrote it.** `updated_at` and `updated_by_run` are set together, the revising run cannot precede the introducing one, and neither may name a run the day did not record. The manifest names the model per run, so an item's words stay joinable to the model that wrote them after a later run rewrites them.

## Four things that bite when you change a model

- **Adding or removing a field - even an optional one with a default - breaks every fixture of that model.** The serializer emits exactly the model's keys, so the round-trip test fails on every committed fixture at once, and a removed field additionally fails validation because the models forbid unknown keys. Update them in the same commit, respecting sorted key order. A run of fixture failures right after a field change is the expected signal, not a regression to hunt.- **A same-day second revision stamps `version` to the minute**, `YYYY-MM-DDTHH:MM`. That string sorts *after* the bare `YYYY-MM-DD` of the same day, which is exactly what the newest-first `changelog` needs - the revision lands at the top rather than under the entry it supersedes. The base model enforces newest-first **and distinct** at class definition, so two branches that both stamp today's bare date on one contract produce a module that raises `TypeError` on import and takes the whole suite with it. When several branches will touch one contract, stamp to the minute from the first of them.
- **pydantic-core's regex engine has no look-around.** It is the Rust engine, not Python's `re`. A `StringConstraints(pattern=...)` containing `(?!` or `(?<=` raises `SchemaError` when the class is built, so the failure arrives at import time rather than at validation. Spell an explicit segment grammar instead of a negative lookahead.
- **A pattern on a shape the decoder sees must bound its own length.** The native schema-to-grammar converter can ignore `maxLength` when it uses a `pattern`. Put the limit in the pattern and check the emitted schema with the [native converter](../summarize/model-boundary.md#what-proves-the-two-sides-agree), not just the application validator. The decoder's startup proof checks a small constrained reply, not every field of the full schema.
- **Generate the schema in validation mode, not serialization mode.** `model_json_schema(mode="serialization")` marks every field required, which would make "a config file may omit a knob" a lie in the published schema. `Contract.json_schema()` uses validation mode and post-processes only `version`.
- **`DateStamp` counts digits and nothing else.** `DATE_PATTERN` in `backend/idhazh/contracts/base.py` is `^\d{4}-\d{2}-\d{2}$`, so `2026-13-45` is a valid `DateStamp` everywhere in this repository, and the caller that reaches for `date.fromisoformat` is where it finally fails - with a bare `ValueError` naming neither the field nor the payload. The pattern cannot bound a month or a day without look-around, which pydantic-core's engine does not have, so the check belongs to whichever function turns the string into a date. **A field typed `DateStamp` is not a field that has been checked**; bound it where you use it, and say so on the line.

## `$id` is relative, on purpose

Each schema's `$id` is the stem's filename form, not a URL. A reader handed one identifies it offline, with no network call and nothing to 404 - which matters because a schema that only validates when the internet is up is a schema nobody runs.

## What holds a change in scope

A contract change that meant to add a field and also reworded a changelog entry is the failure this catches. Compare parsed schema trees before and after the change, including every value nested under `changelog`. Searching diff lines for the `version` and `changelog` keys misses a changed sentence whose key line did not move.

## The persisted surfaces

The shapes this subsystem owns. `CLAUDE.md` section 10 states the three rules that bind them; this is the list:

| Surface | Written by | Read by |
| --- | --- | --- |
| **Stage payloads** | Each pipeline stage | The next stage, and any re-run |
| **The eval ledger** | The record and assemble stages, through the ledger door | The dashboard, and any trend query |
| **The fingerprint ledger** | Nothing since 2026-09-12 | Anyone reading the ten rows it already holds |
| **The source ledgers** | The assemble stage appends the published ledger; no job files a new seen, feed-health or retirement row | The planner, deciding whether an article already ran; the console and its band, reading the saved feed-health rows |
| **The run manifest** | The assemble stage | A later run, and anyone auditing what produced what |
| **Config** | A human | Both `backend/` and, where a surface needs it, `frontend/` |
| **Published payloads** | The assemble stage | The published site |

## Run manifest count windows

`RunManifest.runs[]` is one record per run. All counts inside that record use
that same window.

- `items_planned`, `items_succeeded`, `items_failed` and `items_skipped` count
 only that run.
- `verticals[]` is empty on a run recorded now. On an earlier run's record,
 `verticals[].planned` counts the items that run planned for that vertical and
 `verticals[].published` counts the items that run introduced into the day
 payload for that vertical.

The whole-day count lives in `digest.json`: `items.length` and
`verticals[].count`. A later run appends to the day payload, but it must not make
an earlier run's plan look larger than it was.

When continuing a saved historical edition, the Publisher recalculates those
legacy published counts from that exact day's stories and their introducing run.
Section-labelled items do not count toward the old feed verticals. The
migration leaves plan totals and model settings unchanged. The Console reads
the matching edition only if a saved manifest needs this repair to validate.

The Publisher takes the start time and rank version from the admitted
selected-articles file, and the pipeline inputs and scorer version from Work's
validated members. It reads the model preset, sampling policy and configuration
digests from the admitted source revision, not the recovery checkout. A retry
keeps that provenance. Its completion clock and
[digest payload inventory](../publishing/console-site-size.md) describe the
candidate prepared against the new base.

## Design rationale

Keep the planner and the digest readers of its selected-articles file
independently valid so recovery can read the file a run's workers read without
the live planner. This is the best
design we know today, not a permanent limit. Evaluate a proposed improvement
by what it changes and costs. When it holds up, update behavior, contracts,
docs and compatibility together. Supported API versions remain binding, and
platform and trust limits still apply.

**The generated layer went on 2026-09-23, and the hand copy plus two tests replaced it.** Until that date a generator wrote 66 JSON Schemas and 66 TypeScript modules from the Python models, and CI regenerated both and failed on any diff. What it bought was real - a Python model, a JSON Schema and a TypeScript interface cannot be kept in step by hand, and the failure is always the same one: two of the three agree and the third was edited in a hurry. What it cost was the reviewer's attention: one commit in ten touched those two trees, so about one review in ten opened on 1,573,101 bytes of regenerated diff, and six names in two frontend modules were the whole of what any of it served. Sixty-one of the sixty-six schemas were read by nothing but the gate that checked they had been generated. The replacement is narrower and says the same thing: the copy is small, it is hand-written, and three named tests fail when it falls behind. Authority: Fowler.

Making `version` a date-stamp rather than an integer is a small choice with a specific payoff: when an old payload turns up, the question is always "how old is this shape?", and an integer cannot answer it without consulting a table. Authority: Fowler.

**The private path rule belongs with shared process contracts.** A command must
not depend on a server package merely to reuse a checkout-relative path
validator. Moving the one schema keeps the listener's public import compatible
while letting process-only consumers depend on the shared contract package.

**What the replacement does not cover, stated rather than implied.** A generator held every shape in step whether or not anybody had thought about it; three tests hold the shapes somebody named. `frontend/src/lib/payload/types.ts` is the gap: it mirrors four contracts by hand and no test binds it. That was true before this change too - it was the one mirror the generator never replaced - but the generated tree beside it made it look like an exception rather than the rule. Binding it is a row nobody has written.

Each packed compact entry carries the SHA-256 of its file's exact Parquet bytes
(`file_sha256`). `rows` and `bytes` cannot identify same-sized content changes,
while hashing a whole compact index would reread unrelated days. One digest on
the covering entry lets every day covered by a changed yearly file refresh,
without changing identities for unrelated entries. Older indexes remain
readable: a reader checks the digest only when the entry has one.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Hand-write the JSON Schemas | Not authorable at scale, no cross-field invariants, no edit-time checking, and it still has to be kept in step with the producer. | Fowler |
| Generate the Pydantic models from the schemas | Reverses the direction: the readable, invariant-carrying artifact becomes the generated one, and the invariants have nowhere to live. | Fowler |
| Integer schema versions | Not self-documenting. The date-stamp is ASCII-sortable and answers the question a reader of an old payload actually has. | Fowler |
| Absolute URL `$id` | Makes offline validation depend on a network fetch, and on a URL that has to keep resolving forever. | Carmack |
| Keep the generator for the six names the frontend uses | A generator that runs over one contract is a generator, with its command, its gate and its regenerated diff. Six names are a copy and three tests. | Fowler |
| Delete only the 61 schemas nothing imports | The count is a fact about one day. The next contract adds a sixty-seventh and the generator still runs in full. | Fowler |

`RawDayIndex` remains a Python contract for the preserved historical listing
fixture. `backend/tests/contracts/test_raw_day_listing_fixture.py` checks that
fixture's legacy shape and digest. The compact-only explorer has no frontend
`RawDayIndex` copy, and the site build no longer writes or stages raw-day
listings.

## Similarity reason compatibility

`pair-verdicts` and `threshold-history` use native declarations under
`packages/common-contracts/src/similarity-judge/`; service modules reexport
them and retain CSV parsing and config I/O. The runner report stays
service-owned. The [ledger bridge](persistence.md#the-door) derives columns
from concrete native Zod objects, with historical preprocessing separate.
Native contract tests cover pair coherence, threshold decisions, diagnostic
evidence and historical admission. `council-ledger-reader.test.ts` and
`judge-admission.test.ts` hold original-digest and identity refusals,
whole-row settlement, historical layouts and real Parquet lifecycle checks.
`services/content-similarity-judge/test/replay-threshold-advice-cli.test.ts`
holds historical threshold shapes and contextual feedback/draw replay. Native
panel bindings retain frontend field-set and vocabulary checks, including
nested JSON diagnostics. The existing five named contract fixtures belong to
these native tests and remain unchanged. There are no Python row declarations
or hand-kept publication column projections for these ledgers.
Their current schema stamp is `2026-12-21`; older stamps remain readable.

Missing `verdict_reason`, `verdict_swapped_reason` and `canary_reasons` cells
default to null. Historical files need no rewrite. Known pre-reason CSV headers
are expanded with empty reason cells at intake; unknown headers still fail.
The native publication schema includes the nullable text columns.

Current threshold-history declarations omit the unused tail totals, move deltas,
pull spreads, timeout and decode-clock copies, and merge-floor support. The
native reader removes only the explicitly
named retired keys before strict validation, accepting absent, null and populated
historical cells while refusing misspelled or other unknown keys. Held decisions
use the before and after thresholds. The runner report retains its clocks and
timeout count. Historical file bytes and row stamps are not rewritten on read.
Publication checks accept only the named retired extra columns, including
files sharing the current UTC schema stamp. Ordinary compaction writes the
current column set and removes the retired values from replacement files;
their previous bytes remain in git. Browser queries continue to read older
physical layouts until those files are repacked.

Reasons are unchecked display-only model text. Each non-null reason needs a
recorded NO or UNCLEAR in that order. `canary_reasons` is canonical compact JSON
text mapping an existing canary ID to exactly `[forward_reason, swapped_reason]`;
each cell may be null. It does not alter the six-cell `canary_answers`.

### Design rationale

Read-time contracts cannot depend on today's decoding configuration: a later
run must still read a note produced under an earlier operational cap. The fixed
format ceiling is 1,024 characters per reason, restricted to ASCII U+0020
through U+007E (space through tilde). Empty text, controls and non-ASCII fail.
The JSON cell is bounded to 65,536 characters before parsing, at most twelve
IDs of at most 128 characters, and exactly two notes per ID. This accommodates
the full bounded set even when every quote or backslash needs JSON escaping.
These ceilings bound persisted input; they are not tunable decode budgets.

The [judge's `explanation.max_chars`](../../concepts/config/content-similarity-judge.md) is the smaller operational cap enforced
by the request grammar and reply validator, within the format ceiling. No reason
generation is enabled by default. A separate nullable
column preserves old positional answers; a seventh answer cell would require a
dual-format reader and change the console boundary.

## See also

- [determinism.md](determinism.md) - what a run records about its own inputs, and the one alarm built on it.
- [../extraction/elements.md](../extraction/elements.md) - the element shape: six kinds, two tiers, and why the verbatim slice is called `span_excerpt`.
- [../sources/freshness.md](../sources/freshness.md) - why the published ledger files by day, and what its cover buys.
- [../sources/item-health.md](../sources/item-health.md) - the fastest-growing shard, and what would move it to a shorter period.
- [../../concepts/partitions.md](../../concepts/partitions.md) - the month partition as a pattern: the freeze rule, and the four cases an append-only writer gets wrong.
- [../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - the ledger sizes the shard rule is argued from.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - the stages whose payloads these are.
- [../../concepts/config.md](../../concepts/config.md) - config as a versioned contract like any other.
- [../../concepts/telemetry.md](../../concepts/telemetry.md) - the event envelope, which is deliberately not one of these shapes.
- [../../concepts/evaluation.md](../../concepts/evaluation.md) - the eval ledger row.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #3, section 1a, section 4, section 10.
