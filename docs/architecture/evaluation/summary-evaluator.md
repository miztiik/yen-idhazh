# How the standalone Python API serves UniEval evaluation

**Last Updated**: 2026-12-18

How `summary-evaluator` serves standalone UniEval summary evaluation on its
dedicated loopback listener with an isolated queue and owned model worker,
alongside the separate TypeScript
[faithfulness scorer](hhem-evaluation-api.md) (`127.0.0.1:8797`). Exact routes,
settings and diagnostics live in the
[server reference](../../reference/summary-evaluator-api.md).

## Explicit composition

Each Uvicorn process binds UniEval's committed loopback listener (`127.0.0.1:3011`
in `config/summary-evals/api.json`) before model startup. Standalone HHEM
runs in the independent TypeScript `services/faithfulness-scorer` process, so
stopping either evaluator never affects the other or its model session. The
neutral [local Python API host](../local-api-host.md) owns the listener, FastAPI
lifespan, request guard, health route and exact Uvicorn exit. A fixed evaluator
registration binds `unieval` to `unieval/create_api_component.py`. Setup runs
only when `unieval` is enabled and mounts only its native FastAPI router.
UniEval never generates a summary, calls HHEM or chooses a model from request
text. The listener has no generation router, forwarder or upstream proxy.

The UniEval adapter owns its settings validation, controller construction,
startup, shutdown, native health observation and refusal of unsafe Host/Origin
headers. Typed callbacks expose the worker's configured bounds and observed exit
without making the neutral host inspect an opaque controller. One service
operation is created before logger and controller construction and supplied to
the neutral host; model-load and lifecycle diagnostics belong to that branch.
When `propagate_trace_context` is enabled, each request receives one child span
stored by the host.

UniEval has its own explicit router, frozen settings, finite queue and owned
model process. Its [four-score calculation](unieval-api.md) is self-contained.
With `enabled_routes` empty in offline ASGI composition checks, UniEval neither
loads its optional model dependencies nor reads its configuration.

The installed package is `summary_evaluator` under
`services/summary_evaluator/src/`. `serve_http` assembles requests and logs;
`unieval` owns scoring and worker supervision; `shared` provides strict
primitives, bounded transport, queue mechanics and process identity without
importing `unieval` or `serve_http`.

## Real readiness and independent work

Application health (`2026-12-17`) reports the exact `service_instance_id`,
`enabled_routes`, `unieval` component state and diagnostic-file availability.
UniEval readiness requires its observed model and owned worker identities (whose
PID differs from the HTTP API PID). Callers (`@idhazh/summary-eval`) supervise
the Python process directly, verify application and model readiness, and isolate
failures so an unavailable UniEval service never cancels or erases a completed
sibling faithfulness score.

Heavy model inference runs in the owned worker process, not on the HTTP event
loop. Model loading starts in the application lifespan at service startup. The
finite queue reserves capacity before body reading, enforcing Host/Origin
checks, bounded UTF-8 JSON reads, disconnect cancellation and absolute input,
queue and evaluation deadlines.

## Owned shutdown and diagnostics

The application lifespan closes the UniEval controller within its declared
shutdown wait. Disconnect cancels admitted scoring work and retires or replaces
the owned worker with confirmed process exit before spawning a replacement.

Standard logging formats validated `ApiDiagnosticData` records as CloudEvents
1.0 JSONL (`2026-12-17`, `source: "/fastapi-server"`) to stderr and the named
diagnostic file (`fastapi-server_unieval_{yyyy_mm_dd}_{run_id}_{attempt}.log`).
A failed file mirror emits `LOG_FILE_UNAVAILABLE` on stderr and sets
`log_available: false` without invalidating completed model work.

## Design rationale

UniEval inference stays in its isolated Python environment because the official
T5 summarization checkpoint ships PyTorch weights, not a ready ONNX export.
The existing tokenizer preserves exact source spans, and Punkt preserves the
summary sentence boundaries used in
[windowed consistency scoring](unieval-api.md#complete-source-processing).
Keeping this implementation avoids maintaining a custom model conversion or
rewriting the scoring. HHEM uses ONNX weights in the separate TypeScript scorer.

`config/summary-evals/api.json` declares only `listeners.unieval` as of
`2026-12-17`. `serve_http/contracts/previous_api_settings.py` retains read-side
compatibility for `2026-11-08` and `2026-11-07` configurations, resolving only
`unieval` and refusing retired `hhem` and `coverage` routes.

## See also

- [../local-api-host.md](../local-api-host.md) - neutral listener, lifecycle,
  request guard and trace ownership.
- [../../reference/summary-evaluator-api.md](../../reference/summary-evaluator-api.md) - UniEval server settings, routes and diagnostics.
- [../../reference/api-routing.md](../../reference/api-routing.md) - dated first-party routes.
- [hhem-evaluation-api.md](hhem-evaluation-api.md) - TypeScript standalone HHEM evaluation.
- [unieval-api.md](unieval-api.md) - four-score UniEval calculation and source windows.
- [../../reference/summary-evaluation-workflow.md](../../reference/summary-evaluation-workflow.md) - TypeScript `@idhazh/summary-eval` caller.
- [../../how-to/run-the-gates.md#independent-python-service-contracts](../../how-to/run-the-gates.md#independent-python-service-contracts) - offline checks.
