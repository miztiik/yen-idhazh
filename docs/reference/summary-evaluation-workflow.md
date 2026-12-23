# Summary evaluation workflow

**Last Updated**: 2026-12-23

Which inputs, saved results and process outcomes belong to the manual
`summary-eval-tests.yml` workflow. Its task programs live in the TypeScript
`@idhazh/summary-eval` package under `tools/summary-eval/`; evaluator
calculations remain separate loopback HTTP API operations.

Unit, contract and integration tests live in `tools/summary-eval/test/`, beside
the TypeScript entrypoints and run in the native CI gate. The standalone
UniEval service and its TypeScript wire binding are verified by the `unieval`
CI job.

`tools/summary-eval/src/run-summary-eval.ts` dispatches `prepare`, `generate` or
`evaluate`; `tools/summary-eval/src/run-summary-report.ts` renders the combined
saved-result JSON and escaped Markdown report. `tools/summary-eval/src/machine-task.ts`
supervises the `machine` listener (`services/host-probes/src/api/serve-machine-apis.ts`)
under `@idhazh/serve-pipeline-apis` for host fingerprinting, CPU/RAM sampling
and source-text turn-marker checks (`@idhazh/host-probes`). During evaluation,
`supervise-faithfulness-api.ts` dynamically supervises `services/faithfulness-scorer`
(`127.0.0.1:8797`), while `supervise-unieval-api.ts` supervises the standalone
Python `summary_evaluator` UniEval process (`127.0.0.1:3011`). The workflow
runs both Bun entrypoints from the repository root with `--root .`.
Workflow filenames, artifact names and private output directories retain their
committed spellings.

## One model and one generated answer

The form requires `source_text`. Optional `reference_summary_text` preserves an
independent reference; optional boolean `evaluate_relevance` defaults `false`.
Only the exactly empty form reference means absent; whitespace-only or null
references are invalid. Optional string `consistency_source_mode` accepts
`full_source_prompt` or `all_source_windows`; omission or empty uses UniEval's
committed default (`full_source_prompt`). This control is sent only to UniEval,
never generation or HHEM. Optional `models_file` is a JSON path relative to
`config/`, defaulting to `config/idhazh.json.models_file`.

One dispatch selects one summarizer. `config/summary-evals/workflow.json`
owns `generation_prompt_file`
(`prompts/generate-evaluation-summary.txt` relative to `config/`), caller byte
limits and run-local output directories. Preparation observes the selected
model's current source files and runtime release. Generation verifies that
observation without looking it up again, and calls the
[leased serving API](api-routing.md#current-llama-serving-family). The
preparation reader still accepts earlier evidence for reporting, but generation
requires the observed preparation. Generation and evaluation receipts keep
their original formats. Neither scorer reads `workflow.json`.

Source text enters only the fenced user-data turn after source-text turn-marker
and sanitizer checks; it never selects a shell argument, filename, model
destination or system instruction. Constrained JSON decoding requires `title`
and `summary` fields and rejects empty, truncated or token-limit-stopped
answers. Both evaluators receive the validated `summary` string unchanged. When
supplied, `reference_summary_text` is hashed in `prepare` and sent only to
UniEval and the escaped report.

## Visible tasks and owned children

Table A - Task order

| Id | Task | Work and ownership |
| --- | --- | --- |
| A1 | Prepare | Validate workflow inputs, observe the mutable model sources and selected release once, and fetch and verify the named assets. |
| A2 | Generate | Reverify the staged bytes, start the owned llama.cpp child under the serving API, prove its template and constrained reply, and write `generation.json` from a validated API reply. Close the machine profile and confirm the model exited before evaluators can load. |
| A3 | Evaluate | Validate generation and its confirmed shutdown. Prepare each scorer's assets, start its owned process, score the saved pair independently, and confirm shutdown. A failure at any of these boundaries does not stop the sibling scorer. |
| A4 | Report | Read saved JSON artifacts under `backend/var/summary-eval-tests/`, write `results.json` and escaped `report.md`, and append `report.md` to `GITHUB_STEP_SUMMARY`. |
| A5 | Retain | Upload `results.json` and `report.md` on success or failure; upload `logs/` and `native-logs/` after errors or cancellation. |

Only `prepare` receives `GITHUB_TOKEN` (for `@idhazh/select-runtime-release`
GitHub release lookup when `LLAMA_CPP_RELEASE` is unset); missing authentication
fails before network work with `ASSET_AUTH_MISSING`.

Each scorer's readiness wait and evaluation call are isolated: if one scorer
fails startup, health verification or scoring, a ready sibling still completes
and preserves its score in `evaluation.json` and `results.json` (`status: "partial"`).

## Same-run files and status

Table B - Named output under `backend/var/summary-eval-tests/`

| Id | File | Meaning |
| --- | --- | --- |
| B1 | `run.json` | `PreparedRun`: run/attempt, UTC start, source revision, observed model and runtime release, source and nullable reference digests, relevance selection, status and safe errors. |
| B2 | `generation.json` | `GenerationReceipt`: observed loaded model, exact summary text and digest, bound identities, status and safe errors. |
| B3 | `generation-phase.json` | `PhaseEvidence`: host and server outcomes, shutdown and errors, bound to `generation.json` by `generation_sha256`. |
| B4 | `evaluation.json` | `PhaseEvidence`: validated native scorer results, owned-process health and shutdown, host CPU/RAM and safe errors. |
| B5 | `results.json`, `report.md` | `PipelineEvidence` and its escaped Markdown report. |
| B6 | `logs/`, `native-logs/` | Append-only CloudEvents JSONL logs (`fastapi-server_unieval_*.log`, Hono `faithfulness-scorer` and `machine` evidence) and `llama-server` lifecycle records. |

Combined `complete` status requires completed generation, complete HHEM, every
applicable UniEval dimension without errors, host readings and confirmed child
shutdowns. Any completed scorer dimension alongside an evaluator, host or
cleanup error produces `partial`; absence of any completed score produces
`failed`.

An unopenable or unwritable mirror warns and records that the log is unavailable.
It does not cancel useful model work. Actual worker, API or cleanup failures
still fail the task. There is no log-volume quota, rotation framework or custom
retention period. Hard runner termination cannot promise a final upload.

Machine-helper failures emit brief body-free caller diagnostics to stderr and,
once startup identity is validated, a private failure packet with a safe cause
code and any observed HTTP status. The caller validates the owned identity before
retaining that code in phase errors and reports. Fast child exit does not erase
an already received failure packet. Original work and cleanup causes remain
separate; raw exception text and invalid configuration values are not emitted.
Machine samples keep their native phase labels. The first retained sample can
be a poll; a complete profile still requires an observed closing sample.
After observing child exit, the owner drains its control reader within the
existing forced-stop bound before falling back to a generic exit error. Cleanup
also retains a startup cause recovered later, even when readiness was never
reached, alongside the actual cleanup cause.
No Hono log or server outcome is invented when validation stops the helper
before its supervisor starts.

Only the declared generation result and escaped report contain the generated
summary. The report re-reads the bounded event for source and independent
reference disclosures. All three are literal text, not interpreted HTML. If their escaped
Markdown exceeds the platform's one-MiB step-summary limit, report publication
fails explicitly while retaining the complete report artifact.
Validated HTTP results and actual exits establish success, not terminal-log
matching.

The report leads with actual work and failures before the four named score fields,
their plain meanings, actual consistency mode, source spans, sentence and
comparison counts, model identities and hardware evidence. Its completion
denominator counts applicable dimensions, not always four. Each row distinguishes
complete, skipped and failed work. A supplied but unused reference is disclosed
as unused; its hash alone never implies scoring. The
[native UniEval reference](unieval-api.md) owns score meanings and limitations.
There is no overall grade or publication rule. Each failure names its service and any observed HTTP status;
cleanup errors also name the generation or evaluation phase that owned them.
Beside server-log availability it directs failed or cancelled runs to
`Artifacts -> summary-eval-tests-server-logs`, using the matching filename in
the server table.

## Design rationale

Separate preparation, generation, evaluation and reporting keep model memory
lifetimes visible. One saved answer allows real service restarts without
changing what an evaluator sees. Capturing the independent reference before
generation prevents a generated-answer fallback without forbidding coincidental
text equality. Independent native results retain useful work when a sibling
fails. Named run-local configuration copies reuse
the current model and machine readers without editing shared defaults or
adding another server configuration authority.
Binding a separate relevance boolean and nullable reference identity preserves
the same-run guarantee without forcing a reference into ordinary source/summary
evaluation. Retained reports keep their original bytes and meaning. The current
caller reads only its same-run receipts. To re-render a complete older handoff,
use that run's recorded checkout and its named report reader; do not rewrite it
with the current contracts. The standalone UniEval package still reads its
named historical native result families.

A named instruction file makes the task independently editable without mixing
its title/summary answer with the generator API's different product. Resolving
it before request construction preserves fresh calls and independently supplied
references while keeping orchestration controls in the workflow.

The workflow adds no Python model binding, collector dependency or root
workspace. The reusable FastAPI composition, unchanged Hono application, frozen dependencies, native
asset tools and request/final-answer readers do the actual work.
Explicit per-call and per-launch values connect actual work without ambient
state or a tracing SDK, exporter or store. Separately dated transient wrappers
avoid changing saved machine, phase and report projections. Compatible readers
preserve old absence rather than manufacture ancestry; optional tracing cannot
change the native scoring proof or completion policy.
The evaluation application is not a generation proxy: the workflow already
owns the native model, so a second forwarding process would add a readiness
and shutdown dependency without doing another task.

The pinned native decoder refuses unanchored regular-expression patterns.
Generation therefore derives string-length constraints from its answer model;
the same model's final-text validator still refuses whitespace-only or invalid
UTF-8 answers without changing accepted text.

## See also

- [Run and inspect the workflow](../how-to/run-hhem-evaluation-api.md)
- [Shared Python API](summary-evaluator-api.md)
- [Serve pipeline APIs](serve-pipeline-apis.md)
- [Model-file selection](../concepts/config/model-file.md)
- [Native HHEM operation](hhem-evaluation-api.md)
- [Native UniEval operation](unieval-api.md)
