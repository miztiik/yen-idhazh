# Pipeline summary evaluation

**Last Updated**: 2026-12-18

How `Yen-Summarizers` and `Yen-AI-Pipeline` score their saved summaries and
report native results without changing generation or either evaluator API.

## Saved inputs

`tools/summary-eval/src/export-saved-summaries.ts` reads the existing capture with
its own validator and writes evaluation request JSONL. The TypeScript caller
(`tools/summary-eval/src/run-score-saved.ts`) validates every line with
`EvaluateFaithfulnessRequestSchema` (`2026-12-17`) before starting either
evaluator, and passes the identical unchanged source and summary to UniEval.
An empty, malformed, oversized or duplicate-request handoff fails explicitly.

Table A - Generation producers and scoring inputs

| Id | Producer and saved file | Source | Summary |
| --- | --- | --- | --- |
| A1 | `.github/scripts/ai-pipeline.ts`; `pipeline-events.jsonl` | `OUTPUT_STRUCTURED.data.result.input_text` | `analytic_synthesis` |
| A2 | `tools/summary-generator-caller/run-summary-api.ts`; `summary-events.jsonl` | `data.request.input_text` | `data.result.data.executive_summary` |

The source is the prepared text actually sent to generation, not the original
extraction audit. The summary-only score covers `executive_summary`, not its
separate headline or key points. Failed inference results and saved experiment
results from a different workflow run are refused. Original captures are not
rewritten.

## Pipeline orchestration

Both workflows install `@idhazh/summary-eval`, `services/faithfulness-scorer`
(with `--ignore-scripts`) and UniEval's frozen Python `--extra model --no-dev`
environment.

`tools/summary-eval/src/run-score-saved.ts` dispatches `stop-generation` and
`evaluate`. `stop-generation` reads only the PID files named by the workflow.
The standard-library Python helper
[`stop-linux-process.py`](../../tools/summary-eval/stop-linux-process.py) uses
the same Linux process descriptor (`pidfd`) to signal the generator and confirm
its exit, so PID reuse cannot redirect the forced stop.
Invalid PID metadata or unconfirmed exit fails the step and prevents scoring.

`evaluate` independently prepares HHEM ONNX assets (`services/faithfulness-scorer/scripts/prepare-assets.ts`)
and UniEval resources (`prepare-unieval-resources.py`) and supervises
TypeScript `faithfulness-scorer` (`127.0.0.1:8797`) and standalone Python
`summary_evaluator --routes unieval` (`127.0.0.1:3011`) concurrently. A failed
preparation, launch or score does not erase its sibling's completed response. No generation, host
measurement or legacy coverage service runs in this phase.

Transport, handoff size, process waits and the output-directory root come from
`config/summary-evals/workflow.json`. Each evaluator retains its own committed
listener and scoring configuration. HHEM evaluates the supplied pair without
the optional second full-source comparison. UniEval follows its configured
consistency mode without truncation or automatic fallback. These workflows
supply no independent reference; the native relevance skip reason is retained.

## Actions output

The caller groups saved scores by item in `GITHUB_STEP_SUMMARY`, with separate
HHEM (`faithfulness-scorer`) and UniEval tables. Metrics are rows and each
evaluator has its own score column and native overall status. UniEval's
consistency row includes its effective consistency mode; relevance retains its
explicit skip reason. Missing values remain unavailable; measured zeroes remain
numeric zeroes. Native errors retain their codes and any measured input-token
allowance.

The configured output root contains `saved-summaries/report.md`
and separate native JSON responses named from
the validated request's recomputed digest. Failed input, scoring or cleanup
fails the evaluation step; artifact upload still retains available generation
captures, request JSONL, native responses, the report and native diagnostics.

## Design rationale

Scoring saved text avoids a second generation and preserves which answer was
measured. Confirmed generator exit separates its memory use from evaluation.
The APIs own score calculation and validation; `@idhazh/summary-eval` owns only
input selection, process orchestration and presentation.

## See also

- [workflow-pipeline-events.md](workflow-pipeline-events.md) - inference captures.
- [summary-generator-caller.md](summary-generator-caller.md) - summary API captures.
- [hhem-evaluation-api.md](hhem-evaluation-api.md) - TypeScript HHEM fields.
- [unieval-api.md](unieval-api.md) - native UniEval dimensions and failures.
- [summary-evaluation-workflow.md](summary-evaluation-workflow.md) - the separate manual generation/evaluation workflow.
