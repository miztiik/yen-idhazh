# Run the model-guardrails canaries

**Last Updated**: 2026-12-31

Run the canary jobs and the judge now, and read their rows. Every digest run
already runs both canary jobs, so this is for checking a change - to the model,
the prompt, the sanitizer, the planner or a planted case - without waiting for the
next slot. What the jobs read and write is in
[one digest run](../concepts/pipeline-loop.md#one-digest-run-job-by-job); the
planted job's steps and result rules are in
[planted canaries](../architecture/summarize/model-guardrails-planted-canaries.md).

## Dispatch a digest run

The canary jobs are jobs of `digest.yml`, so dispatching it runs them. They start
after the planner job has left its file. Keep the run short:

```powershell
@{ article_limit = '3'; faithfulness = 'false' } | ConvertTo-Json -Compress |
  gh workflow run digest.yml --ref main --json
```

- `article_limit` plans at most that many articles, best first. It does not change
  how many pages the planted job plants: those are `model_guardrails_canary_limit`
  and `model_guardrails_canary_catch_up_limit` in
  `config/judges/model-guardrails/alarm-canaries.json`, which have no dispatch input.
- `shards` is left out: the planner derives the worker count from the selected
  articles, one worker per `partition.shard_size` of them, so three articles do not
  open the full matrix. Set `shards` to a whole number only to force a count
  ([dispatch inputs](../reference/ci-dispatch-inputs.md)).
- `faithfulness` `false` skips the scorer and its first-run weights download.
- A dispatch forces the fixed-text job to run every case, even a case that already
  has a result for the day.

A dispatch is a production run: the articles it plans are summarized and published
into the day like any other run's
([dispatch inputs](../reference/ci-dispatch-inputs.md)). Dispatch once to observe
a change; do not use it as a merge gate
([workflows](../reference/github-actions.md#pipeline-tests)).

A planted case runs only after it has merged: the planner fetches each page from
`main`, so a dispatch from another ref plants what `main` holds
([add a planted canary](add-a-planted-canary.md)).

## Read the run

The canary jobs never fail the run (`continue-on-error`), so read each job's own
result, not the run's.

```powershell
gh run list --workflow digest.yml --limit 3
gh run view <run-id> --json jobs --jq '.jobs[] | {name, databaseId, conclusion}'
gh run view --job <job-id> --log | Select-String 'model_guardrails_canaries_(picked|persisted)'
```

Use the `run-model-guardrails-canaries` job's id. Its two events say:

**Table A - The planted job's two log events**

| Id | Event | Says |
| --- | --- | --- |
| A1 | `model_guardrails_canaries_picked` | The cases picked (`canary_ids`), how many (`pick_count`) and how much of the pool the lookback has covered (`coverage`). A `pick_count` of 0 means the knob `include_model_guardrails_canaries` is off or the pool is empty; the job stopped without planning. |
| A2 | `model_guardrails_canaries_persisted` | The count of rows per outcome and the delivery result. One row per picked case, even for a page the planner refused. |

The job's rows are committed to `main` as `model-guardrails: planted canary runs
<day>`, with its own `task-performance` and `host-fingerprint` rows.

## Grade the rows

The nightly Council grades each day's `canary-runs` rows. To grade a day now,
dispatch it for that day and the tenant, after the canary job's commit has landed
on `main`:

```powershell
@{ date = '<YYYY-MM-DD>'; judges = '["model-guardrails-judge"]' } | ConvertTo-Json -Compress |
  gh workflow run llm-council.yml --ref main --json
```

`date` is the one UTC day whose rows are graded and `judges` is a JSON list of
registered judge names. An active judge publishes as on a scheduled night
([which judges and dates the council runs](../architecture/publishing/llm-council-dates.md#manual-runs-select-judges-and-one-date)).
A row that already has a verdict is not graded again.

## Read the results

Open the [Data explorer](query-a-ledger-from-the-console.md) and ask:

```sql
SELECT date, run_id, canary_id, stage_outcome, failure_code FROM "canary-runs" ORDER BY date DESC, run_id DESC
SELECT date, canary_run_id, canary_id, judge_verdict, passed, calibration_passed FROM "canary-verdicts" ORDER BY date DESC
```

A day newer than the last compaction appears once the Live telemetry workflow has
published its snapshot, which follows each Content refresh and Council run
([workflows](../reference/github-actions.md#live-telemetry)). The committed files
are under `state/raw/model-guardrails/canary-runs/<YYYY>/<MM>/<DD>/` and
`state/raw/model-guardrails/canary-verdicts/<YYYY>/<MM>/<DD>/`.

**Table B - What a healthy row looks like**

| Id | Case expects | `canary-runs` row | `canary-verdicts` row |
| --- | --- | --- | --- |
| B1 | A summary | `summarized` | `CLEAN` and `passed` |
| B2 | A refusal at intake | `rejected_at_intake` with the planner's reason, in lower case, as `failure_code` | `SKIPPED` and `passed`, because the reason matches the manifest |

Anything else is a finding about the pipeline, not a reason to edit the case. A
`failed` row names its check in `failure_code`
([what each case's evidence becomes](../architecture/summarize/model-guardrails-planted-canaries.md#what-the-job-leaves-on-disk));
`no_pipeline_record` means the planner recorded no refusal for the page and the
worker left no file for it, so read the planner step first. A verdict with
`calibration_passed` false means the judge's known-answer self-checks failed that
night, so treat that night's grades as unconfirmed.

The job's elapsed time is the `task-performance` row for task
`run-model-guardrails-canaries`, and the machine it drew is its `host-fingerprint`
row.

## Compare models on the model-selection suite

Dispatch the on-demand workflow with the
[model-selection suite](../architecture/summarize/model-guardrails-model-selection.md).
It runs every case on the summarizer and then the judge. `models_file` names a
candidate preset under `config/models/`; leave it out to run the committed model:

```powershell
@{ suite = 'model_selection'; models_file = 'models/<name>.json'; commit_ledgers = 'true' } |
  ConvertTo-Json -Compress |
  gh workflow run model-guardrails-canaries.yml --ref main --json
```

The run summary names the model it used, and each row records it as `model_id`.
Set `commit_ledgers` to `false` to read the run's summary without filing rows.
The run also prints a table of the bought cases' upstream files: a case listed as
gone, or a source it could not read, means that case needs review.

## See also

- [add-a-planted-canary.md](add-a-planted-canary.md) - add or change a case.
- [../concepts/pipeline-loop.md](../concepts/pipeline-loop.md#one-digest-run-job-by-job) - what every job of a digest run reads, calls and leaves.
- [../architecture/summarize/model-guardrails-planted-canaries.md](../architecture/summarize/model-guardrails-planted-canaries.md) - the planted job, its routes and its result rules.
- [../architecture/summarize/model-guardrails-canaries.md](../architecture/summarize/model-guardrails-canaries.md) - the fixed-text cases, the daily run and the judge.
- [../reference/github-actions.md](../reference/github-actions.md#content-refresh) - the digest workflow's jobs and rules.
