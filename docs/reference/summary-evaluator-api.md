# Summary evaluator API

**Last Updated**: 2026-12-17

Which routes and startup settings the standalone Python `summary-evaluator`
process exposes for UniEval scoring. This is a local workflow service, not a
backend for the published site. Standalone HHEM evaluation lives in TypeScript
`services/faithfulness-scorer` ([HHEM reference](hhem-evaluation-api.md)). The
[architecture](../architecture/evaluation/summary-evaluator.md) explains
process ownership and failure handling.

## Configuration and routes

`config/summary-evals/api.json` (`2026-12-17`) owns the `unieval` loopback
listener, diagnostic settings and request-body bounds. Frozen Pydantic models
live in `services/summary_evaluator/src/summary_evaluator/serve_http/contracts/`
and `shared/contracts/`. Current settings, `ApiHealth` and the `ServerEvent`
CloudEvents envelope use version `2026-12-17`. Deployment readers in
`previous_api_settings.py` also accept frozen `2026-11-08` (traced) and
`2026-11-07` (untraced) two-listener, three-listener and single-listener
configurations, resolving only `unieval` and refusing retired `hhem` and
`coverage` selections. Native UniEval health retains `2026-11-04`, request
schemas use `2026-11-08`, and result schemas use `2026-11-09`.

Table A - Listener and CLI selection

| Id | Setting | Meaning |
| --- | --- | --- |
| A1 | `listeners.unieval.host`, `listeners.unieval.port` | Loopback binding (`127.0.0.1:3011` by default; `::1` also accepted). |
| A2 | `listeners.unieval.max_body_bytes` | Maximum request body size (`1048576` bytes / 1 MiB by default). |
| A3 | `listeners.unieval.body_read_timeout_ms` | Absolute input-read deadline (`5000` ms by default). |
| A4 | `--routes unieval` | Resolve maintained `unieval` explicitly. Retired `hhem`, `coverage` and `llama` selections are refused. |
| A5 | `shutdown_timeout_ms` | `15000` ms for Uvicorn graceful shutdown; must not be shorter than UniEval's worker shutdown wait. |
| A6 | `propagate_trace_context` | Required strict boolean (`true` in committed configuration) controlling HTTP and diagnostic W3C trace carriers. |
| A7 | `--log-directory`, `--run-id`, `--attempt` | Optional safe relative POSIX log directory, run identifier and positive attempt supplied by `@idhazh/summary-eval`; defaults to `api.log_directory` and attempt `1`. |

Table B - Native operations

| Id | Route | Meaning |
| --- | --- | --- |
| B1 | `GET /api/2026-11-05/get-summary-evaluator-health` | Application `service_instance_id`, `enabled_routes`, `unieval` state and diagnostic-file availability (`200` when ready, `503` otherwise). |
| B2 | `GET /api/2026-11-05/get-summary-evaluator-schema` | Current OpenAPI schemas without an interactive documentation UI. |
| B3 | `POST /api/2026-11-05/evaluate-summary-unieval` | The [four-score UniEval operation](unieval-api.md), with optional independent reference summary. |
| B4 | `GET /api/2026-11-05/get-unieval-health` | UniEval's observed model, worker and queue state. |

Retired HHEM and coverage routes, `/health` and `/v1/chat/completions` return
HTTP 404. Browser origins, duplicate or unexpected `Host` headers and slash
redirects are refused before reading any request body.

## Safe local refusals

UniEval evaluation refusals return `UnievalResult`. Host/Origin refusals on
health, schema and unknown routes use `serve_http/contracts/error_detail.py`:

```json
{"error":{"code":"HOST_FORBIDDEN","message":"The request Host header is not accepted.","type":"api_error"}}
```

Enabled responses carry the receiving `traceparent` and optional canonical
`tracestate`. Malformed supplied carriers allocate a fresh root (or drop invalid
state) and emit a fixed `INVALID_TRACE_CONTEXT` diagnostic without echoing raw
header text.

## Diagnostics

Standard Python logging writes validated `ServerEvent` (`2026-12-17`,
`source: "/fastapi-server"`) CloudEvents JSONL records to stderr and
`fastapi-server_unieval_{yyyy_mm_dd}_{run_id}_{attempt}.log` (default directory
`services/summary_evaluator/var/server-logs`). Records are bounded by
`logging.max_event_bytes` (`4096` bytes) and never carry source text, prompts,
summaries or raw exceptions. An unwritable file mirror emits
`LOG_FILE_UNAVAILABLE` on stderr and sets `log_available: false` without failing
completed evaluations.

## See also

- [../architecture/local-api-host.md](../architecture/local-api-host.md) -
  reusable listener, lifecycle and request-boundary contract.
- [../architecture/evaluation/summary-evaluator.md](../architecture/evaluation/summary-evaluator.md) - composition and owned lifetimes.
- [api-routing.md](api-routing.md) - dated operations and the native generation exception.
- [hhem-evaluation-api.md](hhem-evaluation-api.md) - TypeScript standalone HHEM API.
- [unieval-api.md](unieval-api.md) - four-score evaluation and error policies.
- [../how-to/run-the-gates.md#independent-python-service-contracts](../how-to/run-the-gates.md#independent-python-service-contracts) - focused offline checks.
