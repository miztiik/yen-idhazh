# GitHub Actions Workflows

**Last Updated**: 2026-12-31

Which workflows run, when they run, and what they may publish.
The [workflow declarations](../../.github/workflows/) are authoritative.
All schedules and run dates are UTC. Every workflow supports manual dispatch.

## Trigger reference

| File | Display name | Automatic trigger | Purpose |
| --- | --- | --- | --- |
| `ci.yml` | `CI` | Pull request; push to `main` | Backend, native TypeScript, site and browser checks, the [Gardener planner's own job](../how-to/run-the-gates.md#independent-typescript-packages-and-services), and the [workflow-file lint](../how-to/run-the-gates.md#workflow-file-lint) when a workflow or action file changes |
| `digest.yml` | `Content refresh` | Scheduled in UTC; see [workflow](../../.github/workflows/digest.yml) | Digest and production state |
| `llm-council.yml` | `LLM-COUNCIL` | Scheduled in UTC; see [workflow](../../.github/workflows/llm-council.yml) | Model judges' verdicts |
| `pages.yml` | `Pages publication` | Scheduled; successful `Content refresh`, `Place new stories`, `Thinkle` or `CI` on `main`; finished `Small model tests` on `main`; manual dispatch; see [workflow](../../.github/workflows/pages.yml) | Static site and `state/raw/pages-publications/` run record (every run, including skips and failures) |
| `idhazh-gardener.yml` | `Idhazh Gardener` | Scheduled in UTC; see [workflow](../../.github/workflows/idhazh-gardener.yml) | Retention and history maintenance |
| `live-telemetry.yml` | `Live telemetry` | `workflow_run` on `Content refresh`, `LLM-COUNCIL`, `Idhazh Gardener`, `Pages publication`, `Thinkle` on `main`; hourly `50 * * * *` UTC; manual dispatch | Uncompacted intraday Parquet snapshots on orphan `live-telemetry` branch and `state/raw/live-telemetry-runs/` run record |
| `thinkle.yml` | `Thinkle` | Daily `30 13 * * *` UTC; manual dispatch, with a named day | `state/raw/thinkle-runs/`, `state/raw/host-fingerprint/` and `state/raw/task-performance/` rows; `frontend/public/lab/thinkle/` when a thinkle passes; [how it works](../architecture/publishing/thinkle.md) |
| `track-topics.yml` | `Track topics` | Daily `30 23 * * *` UTC; manual dispatch | Topic map and report artifacts; `state/raw/host-fingerprint/` and `state/raw/task-performance/` rows |
| `place-stories.yml` | `Place new stories` | `workflow_run` on `Content refresh` on `main`, unless cancelled or skipped; manual dispatch | The next topic state snapshot; `frontend/public/topics/hot-stories.json`; `placement-decisions` artifact; `state/raw/host-fingerprint/`, `state/raw/task-performance/` and `state/raw/topic-metrics/` rows |
| `backfill.yml` | `Vector backfill` | none | Repair closed days' vectors |
| `digest-plan.yml` | `Digest Plan` | none | Seal one selection and its Work controls without Git delivery |
| `digest-work.yml` | `Digest Work` | none | Run one sealed Plan and index that Work attempt without Git delivery |
| `digest-recovery.yml` | `Digest assembly recovery` | none | Check or publish retained work or an explicit independent handoff |
| `idhazh-pipeline-tests.yaml` | `Pipeline tests` | none | Check a model with real articles |
| `feed-ingest-plan-test.yml` | `Feed ingest plan test` | none | Run the real planner HTTP API and publish its completed planner and host metadata |
| `summary-eval-tests.yml` | `summary-eval-tests` | none | Generate natively with one declared model, stop it, score the saved answer through independent HHEM and UniEval APIs with optional independent-reference relevance, and report applicable work and machine/server outcomes without Git delivery |
| `ner-tests.yml` | `spaCy text analysis results` | none | Report native spaCy results for one source at an immutable commit |
| `curious-chat-eval.yml` | `curious-chat-eval` | none | Answer [the chat's case set](../architecture/publishing/how-a-digest-answer-is-written-and-checked.md) with each ladder step (GPU steps on a Mac GPU, the CPU step on a CPU), grade with the faithfulness scorer and a judge model, and report each share beside its limit; a missed limit fails nothing; no Git delivery |
| `yen-ai-pipeline.yml` | `Yen-AI-Pipeline` | none | Generate through the independent summary API, stop generation, and report native HHEM and UniEval scores |
| `ai-pipeline-tests.yml` | `Yen-Summarizers` | none | Generate independent TypeScript summaries, stop generation, and report native HHEM and UniEval scores |
| `article-illustrator.yml` | `Article illustrator` | none | Sample one reviewed headline prompt for separate model workers, show timing, and attach a direct [HTML comparison](../how-to/compare-digest-illustrations.md#run-on-hosted-workers); no digest write |
| `narrate-digest.yml` | `Narrate digest` | none | Read one story per section aloud with each voice model, assess the audio and attach a listening file; from `main`, `state/raw/host-fingerprint/` and `state/raw/task-performance/` rows; [how to](../how-to/narrate-the-digest.md) |
| `model-guardrails-canaries.yml` | `Model guardrails canaries` | none | Run polluted-input canaries and cross-family Gemma 4 12B judging end-to-end over loopback HTTP APIs (`guardrails:8791`, `machine:8788`, `delivery:8789`) without running digest articles |
| `small-model-tests.yml` | `Small model tests` | none | Run summaries, stances and tags on each configured small model, one task per runner; report speed and answers, and publish the [report page](../how-to/test-a-small-model.md#the-report-page) from `main`; [how to](../how-to/test-a-small-model.md) |

Use filenames for dispatch and API calls. `workflow_run.workflows` matches display
names instead: update its callers when renaming a label.

The [HHEM manual procedure](../how-to/run-hhem-evaluation-api.md) covers its
first default-branch registration, exact-ref dispatch and body-free evidence.

The two independent inference workflows' [native scoring phase](pipeline-summary-evaluation.md)
evaluates saved text in the same job; it changes neither generation products nor evaluator APIs.
`yen-ai-pipeline.yml` accepts `models_file` and `ai-pipeline-tests.yml`
accepts `model`. Blank follows `config/idhazh.json`; a named override selects
a validated preset, not a workflow-maintained list.

The candidate-config action stages the named preset and its scratch pointer.
Both workflows prepare one observed model through the shared serving action
and run generation inside that model's owned task. Scoring begins after
the task confirms shutdown. Neither workflow offers a separate repository,
quantization, sampling or destination override. See
[CI model runtime](ci-model-runtime.md) for the shared contract.

In `ai-pipeline-tests.yml`, `feed_url` replaces the existing feed list only
when `input_source` is `feed`. Missing, empty or whitespace-only input keeps
the list in `.github/scripts/ai-pipeline.ts`. The `url` and `text` modes ignore
`feed_url`.

The planner entry `services/feed-ingest-plan/scripts/run-feed-ingest-plan.ts`,
which `digest.yml` and `feed-ingest-plan-test.yml` run, plans over
`config/sources.json` unless a step sets `SOURCES_FILE` to one checkout-relative
file. Only the digest's `run-model-guardrails-canaries` job sets it, to the file
its pick step writes. The
[planner runner](../architecture/sources/feed-plan-runner.md#entry-points-and-controls)
owns the rules.

## Content refresh

The TypeScript planner is the only planner. It selects the day's articles and
derives the worker count; workers do not plan, and no job re-checks another
job's work. What each job reads, calls and leaves is laid out in
[one digest run](../concepts/pipeline-loop.md#one-digest-run-job-by-job); this
section holds the rules.

The `plan-feed-ingestion` job calls the existing local feed planner API and
commits the existing [feed planner ledgers](feed-planner-ledgers.md) for the
live UTC day. If collection reported a run ID and the Git delivery step did
not succeed, recovery can still run after cancellation. If verified output
remains, it uploads only the
[metadata recovery directory](../architecture/publishing/committing.md#adopting-the-publisher-in-another-workflow).

Separately, when the planner verifies both completed files and the run has not
been cancelled, the job reads the run's controls, selects the llama.cpp build
and uploads `selected-articles.json` and `parsed-articles.jsonl` together as
`planner-article-text-<run-id>-<attempt>` for 14 days, even if metadata
delivery failed. An empty parsed export is a valid zero-byte file. Anyone with
access to the run's artifacts can read the files. Neither file is committed or
logged.

The controls step (`services/feed-ingest-plan/scripts/read-digest-run-controls.ts`)
requires a dispatched `date` to equal the planner's UTC day, reads
`run.shard_timeout_minutes` from `config/idhazh.json`, and resolves the
`faithfulness` input (blank runs the scorer). The job's outputs are `date`,
`article_artifact_id`, `dispatch_count`, `matrix`, `shard_timeout_minutes`,
`faithfulness`, `llama_cpp_build` and `llama_cpp_release`. The planner derives
the worker count from what it selected unless the run names one. A manual
dispatch names one only when `digest.shards` is filled in, and it is blank by
default ([dispatch inputs](ci-dispatch-inputs.md)); `max-parallel` follows the
count.

`work` and `assemble` run only when the planner produced an archive, which is
an artifact id output, and download it by that id. The planner job has
`continue-on-error: true`, so a planner failure leaves the id empty and
`require-selected-articles` fails the run instead. A worker takes the articles
whose `worker_assignment` is its matrix value, and a shard with none skips model
startup. A worker given a file works on it: no job compares a checksum, commit,
attempt, stored plan or source list with the file. A failed-jobs-only retry
reuses the archive the first attempt uploaded. Assembly reads the same file; the
diagnostic parsed export feeds no job. A manual date must name the producer's
UTC day; use retained recovery for an older edition.

Legacy acquisition has been removed: rolling back to it would require the
compatible former workflow, code and catalog together, not a planner flag.

The independent `run-model-canaries` job starts after `plan-feed-ingestion`, which
gives it the date and the runtime build. It reads today's raw
`state/raw/model-guardrails/canary-runs/` folder and runs only the configured
canaries that have no [result](../architecture/summarize/model-guardrails-canaries.md)
today; the model, prompt, llama.cpp build and canary-set values are not compared.
When every id has a result the job skips model startup; otherwise (normally the
first slot of each UTC day, or manual dispatch) it starts `llama-server`,
runs `services/model-guardrails` through `serve-pipeline-apis` (`guardrails:8791`),
records elapsed time on `machine:8788`, and commits raw Parquet receipts without
ever blocking digest publication (`continue-on-error: true`). See
[model-guardrails-canaries.md](../architecture/summarize/model-guardrails-canaries.md).

The independent `run-model-guardrails-canaries` job also starts after
`plan-feed-ingestion`, reads its date and runtime build, and runs on every digest
run: `model_guardrails_canary_catch_up_limit` says how many hostile pages a run
plants while a case has no result today, `model_guardrails_canary_limit` how many
it plants once every case has one, and `include_model_guardrails_canaries` switches
the job's work off. It picks the pages,
runs the planner entry over them and the native Work command on the planner's
file as the only worker, and files one `canary-runs` row per page. When it picks
nothing it stops, and when the planner refused every page it skips the model
server. It commits only those rows and its own telemetry, never a planner or
worker ledger, and it uploads no artifact, so `work` and `assemble` cannot read
what it leaves. It never blocks digest publication (`continue-on-error: true`).
The [planted canaries page](../architecture/summarize/model-guardrails-planted-canaries.md#the-digest-job)
lists its steps.

Assemble after worker failures if planning succeeded and the run was not cancelled.
Keep successful items and commit failure records; annotate a planned run that
publishes nothing. Overlapping runs use distinct writer identities: the
[planner history](../architecture/sources/planner-feed-history.md#curated-retirement-and-external-outcomes)
temporarily skips another run's selections, and the
[commit protocol](../architecture/publishing/committing.md) drops items already
held by the day's edition, without a shared queue.

Each work shard also starts the local [text-analysis service](../architecture/text-analysis/text-analysis-api.md)
before its model server, so the work stage can call it over loopback. The shared
[`text-analysis-service` action](../../.github/actions/text-analysis-service/action.yml)
does both halves: `mode: start` before the model server, and `mode: stop` after
the work step, called a second time under `if: always()`. Start installs the
service's own locked environment with `uv` and one spaCy model wheel: the
language in `text_analysis.language` and that language's `default_profile` from
`config/text-analysis/settings.json`. With no language configured, the
preparation script installs every profile it declares. The service binds the
loopback address in that same settings file, and start waits up to 60 seconds
for its health route. Stop ends it whatever the work step did. Nothing is
cached, because every shard would save the same entry. The service log, events
without article text, is uploaded with the model server's runtime log. The
service only adds to what the work stage can do, so a failed install or start
never fails the shard.

A work shard's command also runs inside the job-local APIs its job prepared. The
shared [`prepare-work-apis` action](../../.github/actions/prepare-work-apis/action.yml)
installs locked dependencies and tests the
[search encoder](../architecture/text-encoder.md#the-search-encoder) against the
committed model. When requested, it also installs the faithfulness scorer,
verifies its model files and tests its recorded score cases. It names the ready
APIs in its `prepared` output. The composer,
[`run-work-apis.ts`](../../services/host-probes/src/api/run-work-apis.ts) (the one
program that wraps a command in its APIs), then wraps the command in exactly those
APIs, in the order its list declares. Each wrapper starts its API, hands the
command a binding through the environment and returns the command's exit code.
Without `strict`, an API that fails to prepare is left out and one that fails to
start lets the command run without it. Without the scorer, the shard publishes
unscored items; without the search encoder, it uses phrase tags. With `strict`,
either failure fails the job.
The digest and [pipeline trial](#pipeline-tests) jobs prepare the scorer only
when their dispatch permits it and the checked-out evaluation policy
[draws the run](../concepts/evaluation.md#the-scorer-is-sampled-by-run-and-nothing-else-is).
Work uses the same decision; planted canaries always leave the scorer off.
Only the trials run `strict`. The scheduled Work command opens one owned
machine listener for ready-work measurements and the model owner's verified
close. Record reads the sealed item files after that listener stops. The flat
`items-*` artifact is uploaded before telemetry delivery, even when Work fails.
Work records visual attempts when the decision is made, even if later scoring
never settles the item. Verified Record, visual-attempt, machine and trace bytes
are sealed, not pushed: the Work job has a read-only token and writes nothing to
Git. Each shard
stages those verified files and a manifest naming them by scope, file id and
SHA-256, flat in one directory, and uploads that directory as `work-receipts-N`
for 7 days; Assemble lands them. The manifest carries no path; see
[schemas](../architecture/contracts/schemas.md).
The canary and trial Work commands never deliver production receipts. Read the
wiring on a run: the
step `Prepare work APIs` names `search-encoder` (and `faithfulness` when
enabled and ready), the work log shows one `search-encoder.lifecycle` start
event per work shard. When the scorer is enabled and ready, the work log also
shows a `faithfulness-scorer.lifecycle` event with outcome `ready`,
and its evaluation rows hold `hhem` scores.

Pages publication, digest assembly, vector backfill and CI's backend, site and
browser jobs use the shared `publication-runtime` action. It installs Bun and
the locked native packages, then checks validator startup outside the checkout
before assembly, re-encoding or site work. This startup check reads no ledger
files; the later published-column check still validates the built site's actual
files.

The `assemble` job is displayed as **Assemble and publish digest**. It reads
the planner's file by artifact ID. The Publisher takes worker artifact IDs
and digests from the authenticated current run, not download filenames.
It verifies and opens only the members assigned to each `items-N` directory,
using the planner's `dispatch_count`, including empty trailing workers. A
missing shard does not erase its successful siblings.

Before it builds its candidate, Assemble downloads each `work-receipts-N`
archive, admits every shard on its own and lands the admitted files as one
add-only commit on `main`; see
[landing Work evidence](../architecture/publishing/committing.md#land-work-evidence-from-assemble).
Publication does not wait on the result. The publish step sets the
`work_evidence` output (`none`, `landed`, `refused` or `not-landed`), and
`Fail when Work evidence did not land` marks the job red after the site is
built and gated when it is `refused` or `not-landed`.

The native command owns the [Publisher listener](api-routing.md#current-digest-publisher-family)
and supervises its story services and optional search encoder. It runs the
real named-day and built-site checks before delivery. On confirmed publish,
the caller imports the exact observed tip without moving the checkout's HEAD
or index; the job then runs the ordinary build and bundle gate. This command
and retained recovery need no Python setup. The separate
[corpus job](harvest-corpus-api.md) reads the planner's saved articles and
publishes without Work or assembly.
The separate [review utility](../concepts/evaluation.md#how-a-reviewer-gets-the-tree)
runs after the build and bundle gate, cannot change the digests, and uploads
only private artifacts. Neither optional operation can gate publication.

The Digest planner files the terminal [`persist-data` task](task-performance-api.md#time-a-task)
after its existing metadata delivery. A successful observation can append only
its verified measurement, never expand or replay the metadata batch. The
`planner-delivery-performance` artifact retains that evidence even when the
telemetry append is refused.

## Assembly recovery

`digest-recovery.yml` runs current default-branch code. In `retained` mode
(the default) it reads a completed Content refresh run's latest attempt.
Supply its `source_run` ID. For independent Plan and Work, use `handoff`.
`check_only` defaults to true: the normal precommit checks run in private
scratch, but no candidate commit, push, published-input import, or telemetry
delivery takes place. Set it to false only when the recovered day should be
published. The check counts the items it would publish against `main` as it is
then, so a refresh that lands before the publishing run can lower that count:
the publish drops items the edition already holds.

The utility reads the source attempt's `planner-article-text-<run-id>-<attempt>`
artifact, of which only `selected-articles.json` is used, and builds the plan
from it in memory. It validates the platform artifact checksums, source
run/attempt/code identity and each worker payload against the articles the
planner assigned to that worker. It refuses missing successful-worker artifacts,
expired or corrupt inputs, mixed attempts, unplanned files and foreign local
bytes. It gets the authoritative shard count from the same attempt's
authenticated, contiguous `work (N)` inventory. An input refusal is distinct
from failed checks, cancellation and delivery. Failed workers may have missing
outputs; completed sibling outputs remain, and the normal census records
unfinished items honestly. A source run whose artifacts expired, or that ran
before the planner uploaded its file, cannot be completed this way; the items
artifacts keep 7 days, so that is the window.

Retained recovery also takes each shard's `work-receipts-N` archive from the
same attempt and lands its Work evidence before it publishes, so a landing that
failed or was skipped in the scheduled run heals within the same 7 days. Those
archives are optional: one that is missing, expired, duplicated, unplanned or
fails its digest or run binding is left out and costs only that shard's evidence,
never the recovery. `check_only` admits the archives and reports a refused shard
but lands nothing. The recover step's `work_evidence` output (`none`, `landed`,
`refused` or `not-landed`) fails the job after the build and gates when evidence
was refused or did not land; see
[landing Work evidence](../architecture/publishing/committing.md#land-work-evidence-from-assemble).

The workflow prepares the same native runtime as scheduled publication. Its
`run-digest-publisher.ts` command receives `--source retained`,
`--source-run-id` and `--mode check-only` or `--mode publish`; only the
publishing job supplies the private startup `--permit-push` flag. The command
gets the checkout and Actions identity from the owning job, not the retained
payload. There is no restore-only command.

The recovery execution must differ from the source execution. The planner's
file, worker payloads and content record retain the source run and code
revision. New raw file envelopes and publication receipts name the recovery
execution, attempt and current code. No plan is saved or committed for a
recovery.

Recovery does not plan, fetch source articles, start the summary model or
rerun summaries or judges. A new fragment takes vectors from the search encoder
when it is available. A matching retained source fragment is reused as-is,
including its vectors; conflicting source bytes refuse recovery. Delivery
retries use the sealed fragments without calling the encoder.
Recovery publishes only its independently verified digest. It neither harvests
nor replays corpus inputs; optional harvesting belongs to the normal digest
path ([harvest-corpus-api.md](harvest-corpus-api.md)).
Day contracts, site build, Pages size and published-column checks precede the
commit; the publisher takes the checked day as an argument, so recovery cannot
publish a day that has not been checked. Fresh-main regeneration, immutable
collisions, published-input import, the final site rebuild and bundle gate use
the normal publication path. Both modes keep the terminal result, candidate
receipt and any completed timing evidence in the private `recovery-evidence`
artifact for the same seven-day window as worker inputs. A lost reply with no
terminal result does not authorize a second submission.
Recovery does not start Pages publication; committed changes reach the site on
the publication schedule or through a manual dispatch.

### Independent Digest executions

`Digest Plan` and `Digest Work` run only by manual dispatch on the default
branch. Plan uses the normal planner but delivers no ledgers to Git. It uploads
the original `selected-articles.json` and `selection-evidence.json`. Work
accepts its exact reference, reads the sealed matrix and controls, and runs
the same native Work and Record locally, and stages the same sealed receipts
archive as the scheduled job (`work-receipts-N-<run>-<attempt>`) without
delivering it. The Work index names each shard's receipts archive beside its
items archive, and recovery `handoff` admits and lands those receipts as
retained recovery does. Plan intake and Work indexing use
the checked-out `assemble` deadline (or `default`) from `config/push-retry.json`
without loading the Publisher supervisor or its delivery service. The Work
summary names the archive holding `work-evidence.json`; it covers every
dispatched shard, including empty slots and failed shards with partial output.
If rerunning Work, rerun all jobs: an index cannot combine shards from
different attempts.

For recovery `handoff`, supply the two exact references and leave `source_run`
blank. The Publisher admits their authenticated repository, workflow, default
branch, attempt, archive digest and membership before assembly. A same-day
Plan with the same assignments but different text is still a different Plan.
The selection day and Work run ID identify the fragment, manifest and census;
new writes name the Publisher. `check_only` retains the checked writes and
receipt privately. To publish, submit the same references again, not the
checked candidate. The Publisher rechecks the live base. Neither check-only
nor a mismatched handoff delivers telemetry. See
[operator steps](../how-to/run-the-pipeline.md#run-the-stages-independently).

## Manual feed planner

`feed-ingest-plan-test.yml` calls both real HTTP services on its own runner.
The host service uses committed telemetry, placement and task-selected copy
controls. It returns one completed raw host Parquet file, or an explicit
disabled result. The caller validates it and combines it with the current
planner metadata for the [bounded commit adapter](../architecture/publishing/committing.md#design-rationale).
No raw-day or host index is written, and there is no remote host service or
direct collector call. The workflow records a host fingerprint but does not
profile live planner CPU or RAM.

Three optional age-window controls cover institutional sources, trade press
and community sources separately. Blank follows configuration; otherwise the
input must be a strictly increasing comma-separated list of positive hours.
The workflow resolves an isolated effective config before article collection
and records the same settings in its policy report. These source-based
budgets do not claim article-quality verdicts.

Three tasks close the collection: commit all verified ledgers and write the
report, upload one prepared run artifact, then check completion and clean up.
Finalization owns a separate supervised safe-persist HTTP child and sends its
completed metadata to the existing adapter and Git engine. It does not depend
on the stopped collection listener.
Publication may retain completed diagnostics after planner failure; it never
changes the failed result. The artifact contains selected full text for the
next summarizer, the report and delivery receipt, plus exact uncommitted
metadata only when Git delivery was not confirmed. Ledger rows remain
body-free and go to their normal Git locations, not to an archive in Git.
The Markdown summary shows the host fingerprint first, with L3 cache and total
RAM capacity displayed in MiB. The Git delivery receipt stays in the separate
`delivery-result.json` artifact.
Failed finalization or upload leaves temporary output untouched. Independent
host-probe checks remain in CI and are not part of this manual workflow.
The [manual workflow guide](../how-to/run-feed-ingest-plan-test.md#saved-output-and-failures)
defines the artifact layout and cleanup conditions.
See [host metrics](host-metrics.md) for the fingerprint and its unavailable reasons.

## Manual text analysis

`ner-tests.yml` is a read-only manual workflow. The dispatch selects a branch
or tag; GitHub resolves it to `github.sha`. The workflow checks out that exact
commit with credentials disabled and verifies the checkout before execution.

The workflow syncs `services/text_analysis/spacy` in its own `uv` environment
and installs `@idhazh/text-analysis-caller` with Bun. The TypeScript caller
(`tools/text-analysis-caller/src/run-analysis.ts`) starts the standalone spaCy
loopback API (`127.0.0.1:3020`), waits for bounded readiness, sends one analysis
POST and cleans up the owned process group. Dispatch text reaches the caller
through the workflow event on stdin. Readiness and cleanup are operational
work; no live-check suite, extra inference calls or automatic retries run in
this workflow.

The job display name is `spaCy text analysis`. Its Summary presents
soft-wrapped escaped source once, followed by spaCy configuration and results.
Expandable type-specific entity tables sort by occurrence count descending.
Empty, not-requested, partial and failed states remain distinct.

Only `spacy-results-YYYYMMDD-<run_id>-<attempt>` is uploaded. Its UTC date is
captured once near job start. The always-run upload contains available exact
native `request.json`, `response.json`, validated `settings.json`, complete
standalone `report.md` and `events.jsonl`. Missing native output stays missing
and failures remain nonzero. Offline replay uses these saved files, never a
current repository configuration. The existing retention policy applies. A
report above GitHub's 1 MiB per-step summary limit produces a notice pointing
to the complete artifact report, never an unuploaded combined file. Source
text is visible to run viewers.

This manual result observation does not prove model quality or API correctness;
ordinary required CI remains independent. See the
[manual text-analysis guide](../how-to/run-spacy-tests.md).

## Pages publication

- Build committed data only. Do not run the producer or a model during publication.
- No `pages.yml` job installs or starts Python. Frame CSS generation reads
  `config/appearance.json` through the frontend's native config accessors, and
  `npm run build` uses Node and Bun.
- [`services/pages-publication`](../../services/pages-publication/src/decide-publication.ts)
  holds the rule behind the `decide-pages-publication`
  [API](api-routing.md#current-pages-publication-family); the `decide` job starts
  it, and every publish builds the run's main commit:
  - Automatic publication runs when `Content refresh` or `CI` completes
    successfully on `main`, when a `Small model tests` run on `main` finishes
    without being cancelled, and on a 30-minute schedule that GitHub often runs
    hours apart. The completed workflow starts a new decision; the schedule
    remains the fallback if a completion trigger is delayed or dropped.
    Generated data and documentation can advance beyond the last successful
    deployment or a full passing CI run without requiring CI on the generated
    commit.
  - A pending or failed push CI blocks automatic publication unless a later
    full CI run passes. Changed code must match a full passing CI run;
    documentation-only CI runs do not establish that proof. The lookup reads
    at most the latest 100 push runs and the latest successful manual CI run.
    If it finds no proof and the code differs from the last deployment,
    dispatch CI on `main` or publish manually. Comparisons inspect only named
    tree levels, not the contents of generated data or source directories.
    `config/pages-publication.json` names the CI workflow, its gate job and the
    paths that may change without new proof; everything else counts as code.
  - A manual publish from `main` always publishes.
- PR checks and merges still run independently of site publication. Successful
  `Content refresh` and `CI` completions on `main` now request publication directly,
  subject to the same CI and deployment evidence used by the schedule.
- Cancel superseded builds, but let an active deployment finish. Deploy requires
  a successful build and its complete artifact. These are separate job groups.
- The `record` job runs after every run, including skips and failures. It calls
  the `record-pages-publication`
  [API](api-routing.md#current-pages-publication-family), which writes one
  `pages-publications` row and lands that one new file on `main`. The job fails
  when the file does not land.

## Live telemetry

`live-telemetry.yml` runs the
[live telemetry API](api-routing.md#current-live-telemetry-family)
(`services/live-telemetry`) with concurrency group `live-telemetry`
(`cancel-in-progress: false`) and `contents: write` using the default
`GITHUB_TOKEN`. It installs Bun packages only; no step starts Python. It triggers
after `Content refresh`, `LLM-COUNCIL`, `Idhazh Gardener`, or `Pages publication`
completes on `main`, on an hourly UTC schedule (`50 * * * *`), or via manual
dispatch on `main`. Automatic runs with confirmed matching inputs skip the
build and record no publish attempt; manual runs always reconcile.

The job reads `state/compact/` and bounded tail days under `state/raw/`
(`ledger.live_max_tail_days`), builds settled daily Parquet snapshots and a
validated `state/live/index.json` in a temporary directory, skips pushing when
the branch already holds the same rows, and otherwise commits one parentless
tree and pushes with `--no-thin --force-with-lease` to `ledger.live_branch`
(refusing `main` and the remote default branch). Pushes with the default
`GITHUB_TOKEN` do not trigger CI or other workflows. See
[live telemetry snapshots](../architecture/publishing/live-telemetry.md).
After recording the first publish outcome, one final snapshot pass exposes the
completed run without recording another outcome or overwriting the first result.

## Track topics

`track-topics.yml` places the last 14 days of published stories into topics and
events once a day. The `map` job reads the repository, the previous run's map and
the placement runs' joins, and writes only the state release. The `record` job has
`contents: write` and lands the run's host fingerprint and task performance rows
on `main`, unless a manual run sets `record` off. A dispatch takes `mode` (`auto`,
`fit` or `update`) and `days`; a run with `days` set does not replace the saved
map. See [running every day](../architecture/track-topics.md#running-every-day).

`place-stories.yml` places each digest run's new stories into the tree without
fitting or asking the local model. Its `place` job writes only the state release;
its `record` job lands the rows. It shares the `track-topics` concurrency group,
and both set `queue: max` so no waiting run is cancelled. A dispatch takes
`days`, `empty_start` and `record`.
See [after each digest run](../architecture/track-topics.md#after-each-digest-run).

## LLM council permissions

`llm-council.yml` declares permissions per job, not for the whole workflow.
`draw` reads repository contents. `judge` reads contents and Actions artifacts.
Only `save_council_results` writes contents; it also reads Actions artifacts.
All other scopes are disabled by each job's declared block. See the
[council's permission boundary](../architecture/publishing/llm-council.md#design-rationale-nobody-has-to-notice-a-dead-night)
for the reason and its check.

## Pipeline tests

By default, draw one replayable set of articles for all enabled cases in
`config/pipeline-tests.json`. The `plan` job's draw
(`services/digest-worker/scripts/draw-digest-trial-pages.ts`) writes the drawn pages as
a request file, and the feed planner's page-planning script
(`services/feed-ingest-plan/scripts/plan-given-pages.ts`) reads each page once with
the planner's own fetch, parse and input-limit code and writes the planner's
selected-articles file; every runner passes that one file to `work` and `record`, so
all of them work the same text and record the same item ids. A page that cannot be
read fails the `Plan the articles` step, naming the page's address, its feed and the
cause, before any runner starts a model. The planner script reads no test
configuration: the draw and the planner meet only in the request file, whose shape
the planner's package declares.
Run the real production stages with a separate model server per runner. Let sibling
runners finish after a failure. The report reads each drawn article's files by
name and fails an enabled case with no summary. This tests execution, not model
quality or comparative speed across different runner machines.

Give each case its own trial root named `<case>` to prevent filename
collisions - ledgers land tier-first at `state/raw/pipeline-tests/<case>/` and
`state/compact/pipeline-tests/<case>/`, traces at
`state/raw/traces/pipeline-tests/<case>/`. Only the commit job has write permission. Each
shard seals its results the way a Digest Work shard does and uploads only that
sealed folder. The commit job
(`services/digest-worker/scripts/land-digest-trial-evidence.ts`) admits each shard
with the [publisher's Work admission](../architecture/publishing/committing.md#land-work-evidence-from-assemble),
which recomputes every path and writer from committed config and this run's
identity, and reads every ledger row back before it pushes. A shard that fails a
check, or whose path already holds different bytes on `main`, is refused alone:
the other shards land as one add-only commit through the
[shared Git writer](../architecture/publishing/committing.md#deliver-completed-files-to-main),
and the job ends red. A dispatch that sealed nothing commits nothing and succeeds.
The dispatch never writes production ledgers or digest/site payloads. Gardener
packs its Parquet independently, and Explorer can query that compact data as
separate trial tables.

Each runner of a test case starts the same text-analysis service through the
shared action, before its model server and with the same optional behaviour, and
stops it after the test case; the retained-input job does likewise. So a pipeline
test walks the path production walks. The service log is saved beside the model
server's log, in the case's `runner-<runner>/` folder and in the retained
verification folder. The service answers two requests at a time and refuses a
third with `429 BUSY`, and the work stage does not retry. A test case whose
`n_parallel` puts more than two shards on a runner therefore publishes the items
that lose the race without names; the committed cases hold one or two.

Each runner also prepares the job-local APIs a production shard's command runs
inside, through the same [action and composer](#content-refresh), and runs its
test-case command inside them in `strict` mode: an API the dispatch asked for that
cannot prepare or start fails the test case, so a trial never runs with less than
production has. The search encoder is always prepared, and the shards of one
runner share it. The faithfulness scorer is off unless the
dispatch's `faithfulness` input is on (random mode only), because it is a second
model download on every runner and these tests check that a model walks the path,
not how well it summarizes. That input also passes `--faithfulness` to the runner's
work command. The step `Prepare work APIs` names `search-encoder` in either
case and adds `faithfulness` when requested. The runner's log then carries a
`faithfulness-scorer.lifecycle` event with outcome `ready`.
The shards of one runner share its one scorer. The extra download time, and the
memory a scorer shared by several shards takes beside the model server, are not
measured yet: read the step's time on the first dispatch with the input on, and
measure before dispatching it for a test case whose `n_parallel` is above 1. Once
the scorer is running, a score that fails costs that item its score and the runner
goes on, as in production.

Optional `retained_source_run` and `retained_item_ids` inputs instead select
bounded native Articles from one completed Content refresh attempt. This mode
uses the committed production model for a summary request and, if admitted,
a separate visual request, with fresh private assets and captures. It runs no
experimental case, report, ledger commit or
publication. The [retained-input reference](retained-article-verification.md)
defines validation, native outputs and the distinction between source and replay
provenance. Both inputs empty preserve the random mode.

A successful summary proves execution, not visual generation. The random draw
need not contain a warranted numeric chart. To establish a
generation repair, inspect the actual requests of each named warranted positive
example and of a legitimate no-visual example, retaining their source inputs,
code revision, committed model, runner conditions, decisions and named assets.
Old or authored replies and forced request types are not current generation
evidence. The [visual publication contract](../architecture/publishing/visuals.md)
separates this observation from deterministic worker-to-reader coverage.

Normal publication is a different observation: inspect the next scheduled
Content refresh run and the day Pages actually serves, including the asset's
digest and inventory references. A pipeline-test artifact is not a published
asset, and a cron expression is not an observed run. Do not repeatedly dispatch
the production writer as a merge gate.

## Vector backfill

Enter `days` as a whitespace-separated list of UTC dates in `YYYY-MM-DD` form.
The workflow requires at least one date and passes each as a separate `--day`;
it does not discover historical days. Dispatch without `commit` first.
The native command requires the [owned search encoder](../architecture/text-encoder.md#the-search-encoder)
even if every named day is already complete. Only closed UTC days with wrong
blocks are re-encoded, in full. It runs the shared named-day check and the
built-site size and column checks before a commit is allowed. In commit mode
it rebuilds from the confirmed revision before running the bundle budget:
exceeding that budget does not discard a valid repair.
See the [publication checks](../architecture/publishing/what-stops-a-broken-day-being-published.md)
and [weight rules](site-weight.md).

## Design rationale

- Schedules are best-effort wakes, not proof a run happened or a lock between jobs.
  Separate digest cron lines identify the delayed slot. Inspect actual runs before
  changing cadence; do not infer completed work from cron expressions.
- Only the gardener's `history` job may force-push `main`, under
  [CLAUDE.md section 7](../../CLAUDE.md). It checks whether a rewrite is due, and
  pushes with a lease on the tip it read, so git refuses the push if another run
  pushed meanwhile; it then squashes again on the new tip, up to `push_attempts`
  pushes in all. A quiet cron window cannot replace that lease. Separately,
  `live-telemetry.yml` force-pushes a single parentless commit only to the
  ephemeral `ledger.live_branch` snapshot branch and explicitly refuses `main`
  and the remote default branch.
- Share blocks that must agree, but keep different article-selection rules separate.
  Use approved external action versions; local actions use the checked-out commit.
- Retain the completed planner's article files as short-lived run evidence so
  operators can compare what was extracted with what was selected without
  adding article bodies to Git history or published data.
- The planner's `selected-articles.json` is the one hand-off to workers and
  assembly, and no job re-checks it against another job's work. It is a workflow
  artifact that nothing writes after the planner and that is never committed, so
  a checksum, commit, attempt, stored plan or source-list comparison between jobs
  could only fail a run whose file is sound. Each task checks its own contract: a
  reader validates the file it is given, and publication validates the day. The
  planner job continues on error so a failure after the selection exists, such as
  a lost ledger push, does not stop the day; the artifact id, not the job result,
  says whether there is work, and `require-selected-articles` fails the run when
  there is none.
- A planted canary runs through the digest's own planner entry and `work` stage, not
  a copy of either, so a hostile page is tested at fetch, extraction, the sanitizer,
  screening, selection and the summary. The job keeps the planner's file on its own
  runner and uploads nothing, so the digest cannot work or publish a planted page;
  the only things it commits are its result rows and its telemetry.
- The text-analysis service runs beside the model server in each job that runs
  the work stage - the digest work shards, each pipeline-test runner and the
  retained-input job - not as a job of its own. Article text then goes only to a
  process on the runner that fetched it, at a loopback address committed in
  config, and never over a network between runners
  ([CLAUDE.md Guardrail #11](../../CLAUDE.md)). A job starts the service as
  optional help, so one that will not start costs the job's items only what the
  service adds, not the job. One action starts and stops it, so those jobs cannot
  drift apart; a composite action cannot run after its caller's later steps, so a
  caller names it twice and the second call carries `if: always()`.
- One composer and one composite action define the APIs a work command runs
  inside, so a new API is one list entry and one preparation block and no
  workflow edit. A composite action alone cannot hold the command or the steps
  after it, so each caller would still spell the wrapper chain and drift from
  the others. A reusable workflow for `work` would need inputs for shards per
  runner, config root and whether to commit, which is a trial mode in a second
  file, and its timeout, runner and `env` would live in the called file. So the
  jobs that run a work shard stay jobs of their own workflows: production runs
  one shard per runner and commits it, while the pipeline tests run several
  shards per runner and commit only trial ledgers, and no shared job holds both
  without those inputs. Only the preparation and the wrapper chain are shared.
- The pipeline tests run that wrapper chain in strict mode, where production
  degrades: an API the dispatch asked for that cannot start fails the test case,
  because a trial that silently lacked it would test less than it claims. Once
  an API has started, a failure follows production's own handling, because making
  a dropped optional step fail a test would give that step a second behaviour
  production must not have. The scorer is off by default there because those
  runs did not carry its download and memory and nobody asked them to test it.
- A job downloads only the folders it reads, because committed data outweighs
  code by more than ten to one. A job that reads none of `corpus/`, `state/` or
  `frontend/public/` leaves all three out. Any other frequent job leaves out
  `corpus/story-dataset-1/`, which only the offline study tools read. On
  `ubuntu-latest` a full checkout took about 31 s, without the story dataset
  23 s and without any data folder 5 s (2026-12-29, three runs each). A job
  that starts reading an excluded folder removes that line from its checkout.
  A job that runs `git archive` keeps the full tree, because Git then reads
  every file in the commit and fails when an excluded one is missing.

## See also

- [ci-dispatch-inputs.md](ci-dispatch-inputs.md) - accepted inputs and validation.
- [ci-model-runtime.md](ci-model-runtime.md) - runtime selection, downloads and model checks.
- [ci-environment.md](ci-environment.md) - repository settings and platform limits.
- [../architecture/publishing/idhazh-gardener.md](../architecture/publishing/idhazh-gardener.md) - maintenance tasks and history rewrites.
- [../architecture/publishing/live-telemetry.md](../architecture/publishing/live-telemetry.md) - intraday uncompacted live telemetry snapshots and orphan branch publisher.
- [../architecture/publishing/llm-council.md](../architecture/publishing/llm-council.md) - the nightly model judges.
- [../how-to/run-the-pipeline.md](../how-to/run-the-pipeline.md) - production stages and where they run.
