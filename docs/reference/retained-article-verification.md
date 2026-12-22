# Retained article verification

**Last Updated**: 2026-12-11

Which inputs and native artifacts establish a fixed-input production-call
observation without publishing or fetching an article again.

## Dispatch inputs

The existing `idhazh-pipeline-tests.yaml` workflow accepts an optional retained
mode. Leaving both retained inputs empty preserves the random draw, enabled
experimental cases, report and isolated ledger commit.

Table A - Retained mode inputs

| ID | Input | Rule |
| --- | --- | --- |
| A1 | `retained_source_run` | Positive Content refresh run ID; latest attempt complete with success or failure, as required by native recovery |
| A2 | `retained_item_ids` | Explicit comma-separated, unique native item IDs; at least one and no more than `config/pipeline-tests.json`'s `articles_a_dispatch` |
| A3 | `candidate_models_file` | Must be empty in retained mode; the committed production pointer, model, settings and destination are used unchanged |

Supplying either retained input selects retained mode. A missing companion,
invalid ID, duplicate, overlarge selection or candidate-model override fails
before model startup. Selection order is execution order. An admitted article
gets a summary request, then a separate visual request only after a valid summary
and evidence and context admission. A decline never triggers another call.
No expected visual kind or quality assertion enters either request.

Dispatch a reviewed branch or tag, then verify the run's `headSha` against the
intended commit before interpreting it:

```text
gh workflow run idhazh-pipeline-tests.yaml --ref <reviewed-ref> -f retained_source_run=<source-run> -f retained_item_ids=<first-id>,<second-id>
gh run view <verification-run> --json headSha,jobs,status,conclusion
```

This workflow's existing model-server action starts and checks the committed
runtime and weights. The shared text-analysis-service action starts the local
text-analysis service before it, as production does, and stops it after the
replay; a service that will not start does not fail the job. The replay job
takes its timeout from the existing `budget_minutes` setting, not a separate
verification budget.

## Source validation

The plan job uses the assembly-recovery downloader for the selected run only.
It checks completed source-attempt metadata, platform artifact digests and
artifact ownership, and takes two kinds of artifact: the planner's
`planner-article-text-<run-id>-<attempt>` and the workers' `items-<N>`. The
run's jobs are read only to learn which workers failed. The recovery readers
read the planner's `selected-articles.json` with the same reader the workers
use, give each worker
the articles the planner assigned to it, and validate worker payload
identities. The planner's diagnostic `parsed-articles.jsonl` is not read.

Only the selected eligible `Article` bytes and the planner's file are copied
into the replay input tree. Old summaries, decisions, captures and worker
provenance are not imported as new results. There is no source-page fetch,
re-extraction, history scan, saved case manifest or replay result format. The
replay job reads the saved planner file again and each saved Article, and
checks only that it can use them. Expired or incomplete retained inputs are
errors, not an invitation to refetch. Both kinds of artifact expire on their own
[retention windows](github-actions.md#content-refresh), so an older run, or one
that ran before the planner uploaded its file, cannot be verified this way.

No source attempt or commit passes from the plan job to the replay job.
Preparation logs the validated platform source metadata. Fresh calls separately
log their native `WriterIdentity`, naming the replay execution, attempt and
checked-out commit. The old producer commit need not equal the replay commit.

The two jobs call one program, `backend/utilities/replay_article_calls.py`:

```text
prepare --source-run <run> --item-ids <ids> [--candidate-models-file <file>]
run --source-run <run> --item-ids <ids> --selection-file <file> --execution <replay run>
```

`prepare` prints, and appends to the step's outputs, `date=`,
`selection_file=source/selected-articles.json` and `budget_minutes=`. The
workflow hands `selection_file` to `run`. `--source-run` must be a positive run
ID in both; only `prepare` uses it to download anything. `run` builds its prompts
from cleaned text, so its step runs under `run-listener-task.ts`; `prepare` does
not clean anything
([how a command gets the listener](source-text-api.md#run-a-command-that-cleans)).

## Native outputs and failures

The plan job uploads `pipeline-tests-retained-inputs-<verification-run>`.
The replay job uploads `pipeline-tests-retained-<verification-run>`, including
partial native products when generation fails. Both use the existing artifact
retention window. All replay files stay below the private directory
`backend/var/retained-article-verification/`:

- `source/selected-articles.json`: the planner's file, unchanged.
- `inputs/<item-id>.article.json`: exact selected source Article bytes.
- `outputs/<item-id>/items/inputs.json`: native current model, runtime,
  prompt, schema and runner provenance; extraction/sanitization versions describe
  the retained Article, not an extraction that did not happen.
- `outputs/<item-id>/items/<item-id>.summary.json`, `<item-id>.visual.json` and
  `<item-id>.health.json`: fresh native products, including truthful failures.
- `outputs/<item-id>/captures/`: the native summary capture and, if attempted,
  the visual capture, with prompts, available replies and call costs, plus
  `<item-id>.text-analysis.log` with the caller's span diagnostics.
- `outputs/<item-id>/assets/`: compiled numeric chart data at the native
  relative asset path. This directory is not a publication tree.
- `llama-server.log`: the owned runtime's log.
- `text-analysis.log`: the text-analysis service's log, events without article text.

The adapter supplies a configured `ItemRecorder` and explicit capture/render
roots to the real `summarize_one_item()`, after asking the text-analysis service
for the article's mentions and sentence offsets as the work stage does. Without
verified sentence evidence, the replay uses the existing summary-only request;
pattern readings alone cannot furnish a chart request. The
[caller's `text analysis result` record](../architecture/text-analysis/text-analysis-api.md#one-service-one-bounded-listener)
appears in the `Run fresh native call pairs` step log, as a warning when the
service fails; `analyze_ms` records what the failed request cost.
Configured prompt and reply capture
must both be enabled. Existing source and output paths reject traversal,
symlinks and junctions. A pre-existing output directory refuses a replay rather
than mixing an older result into fresh proof.

A failed summary, missing decision or failed asset write fails replay. A
skipped or failed visual request does not discard a successful summary.
Distinguish `not_reachable`, a failed request and a genuine model decline in
the native decision; a skipped or failed request is not evidence that the
model declined. The existing `asked_the_model` field stays true because the
summary request ran. Read `run_visual_decision` for visual admission and the
visual capture for the prompt and any reply. These observations cannot force
the producer to draw or weaken native validation.

Only the read-only plan and replay jobs run in retained mode. Experimental
cases, their report and the ledger-commit job are skipped. No production ledger,
reader-facing file, deploy or publication is written.

## Design rationale

Fixed retained inputs isolate a producer change from mutable source pages.
Native artifact recovery preserves source integrity, while a separate fresh
output tree prevents historical success from looking like new generation.
Passing a render root through the existing producer keeps its ordinary
production default unchanged without replacing inference or patching globals.

These artifacts prove execution and expose the model's actual choice.
Source-backed usefulness still requires inspecting the named positive and
negative examples. Publication additionally requires ordinary assembly,
inventory references and the served reader on the delivered revision.

## See also

- [github-actions.md#pipeline-tests](github-actions.md#pipeline-tests) - random and retained workflow modes.
- [../architecture/summarize/model-boundary.md](../architecture/summarize/model-boundary.md) - committed model and destination ownership.
- [../architecture/publishing/visuals.md](../architecture/publishing/visuals.md) - visual validation and publication evidence.
