# HHEM evaluation API

**Last Updated**: 2026-12-25

Which fields, identities and startup settings the standalone TypeScript HHEM
evaluator (`services/faithfulness-scorer`) accepts on its `2026-12-17`
document-evaluation routes. The service runs synchronous local CPU ONNX
evaluations on the `faithfulness-scorer` loopback listener (`127.0.0.1:8797` in
`config/hono-server.json`) alongside the `2026-12-16` single-window digest
route. The [architecture](../architecture/evaluation/hhem-evaluation-api.md)
owns admission, window reduction, asset verification and failure handling.

## Native ownership and version

The server and summary-eval caller import the same strict Zod schemas from
`packages/common-contracts/src/schemas/faithfulness-evaluation.schema.ts`.
The server derives OpenAPI and JSON Schema on demand from those definitions.
Importing the contracts does not install or start the model runtime. The caller
checks the observed server, request IDs, response status and model against the
owned session before retaining a score.

The HTTP protocol exposes:
- `POST /api/2026-12-17/evaluate-faithfulness`
- `GET /api/2026-12-17/get-faithfulness-health`
- `GET /api/2026-12-17/get-faithfulness-schema`

Every route requires the configured loopback `Host`, rejects browser `Origin`
headers, requires the private `x-idhazh-faithfulness-lease` header, and sets
`Cache-Control: no-store`. These are transient contracts: callers supply both
texts and save the body-free response; no service response is an authoritative
input to a later pipeline run.

## Request and resolved controls

`EvaluateFaithfulnessRequestSchema` (`z.strictObject`) rejects unknown fields,
numeric coercion and explicit null.

Table A - Request fields

| Id | Field | Accepted value |
| --- | --- | --- |
| A1 | `source_text`, `summary_text` | Required nonblank UTF-8 strings, source first. Blankness is checked without trimming or mutating either string. |
| A2 | `full_source_text` | Optional nonblank UTF-8 string. Required when resolved `hhem_full` is `true`; never substituted with `source_text`. |
| A3 | `hhem_full`, `include_window_details` | Optional strict booleans using startup defaults from `config/summary-evals/faithfulness-scorer.json`. |
| A4 | `chunk_words`, `chunk_overlap_words` | Optional strict integers (`chunk_words >= 1`, `chunk_overlap_words >= 0`, resolved `chunk_overlap_words < chunk_words`). |
| A5 | `request_id`, `correlation_id` | Optional UUIDv4 strings. Supplied spelling is preserved; omission generates a fresh lowercase UUIDv4. |

## Body-free outcomes

`EvaluateFaithfulnessResultSchema` (`version: "2026-12-17"`) is both the score
envelope and the error envelope. It never echoes input text.

Table B - Result fields

| Id | Field | Contract |
| --- | --- | --- |
| B1 | `version`, `status` | `"2026-12-17"`; status is `complete`, `partial` or `failed`. |
| B2 | `service_instance_id`, `pid`, `execution_id`, `request_id`, `correlation_id` | The answering process; execution UUIDv4; nullable caller UUIDv4 values before validation. |
| B3 | `hhem`, `hhem_full`, `hhem_delta` | Nullable finite scores in `[0, 1]`. `hhem_delta` is `hhem - hhem_full` in `[-1, 1]` when both scores exist, otherwise `null`. |
| B4 | `effective_settings` | Resolved `{ chunk_words, chunk_overlap_words, hhem_full, include_window_details }`, or `null` before valid resolution. |
| B5 | `windows` | Nullable `{ primary, full, full_reused_primary }` with `planned` (`>= 1`) and `scored` (`0 <= scored <= planned`). |
| B6 | `model` | Nullable `FaithfulnessModelIdentity` (`checkpoint`, `conversion`, `foundation`, `revision`, `weights_sha256`, `graph_sha256`, `tokenizer_sha256`, `runtime_versions` for `bun`, `onnxruntime`, `tokenizers`). |
| B7 | `timings_ms` | Nullable nonnegative finite `queue_wait`, `primary_scoring`, `full_scoring`, `total` in milliseconds. |
| B8 | `errors` | Closed `ErrorDetail` array (empty on `complete`; nonempty on `partial` and `failed`). |
| B9 | `window_details` | Optional `{ primary, full }` arrays of `{ index, start_word, end_word, score }` present only when `include_window_details` resolved `true`. |

`FaithfulnessHealthSchema` (`version: "2026-12-17"`) reports
`service_instance_id`, `status` (`loading`, `ready`, `stopping`, `failed`),
`pid` (`>= 1`), nullable `model`, `queue_depth`, `queue_capacity` and nullable
`failure_code`. Only `ready` returns HTTP `200`; other states return `503`.

## Safe errors

`ErrorDetailSchema` contains `code`, `phase` (`service`, `request`,
`queue`, `primary`, `full`), nullable `field`, nullable `window_index` and a
fixed `message`. Unknown caller property names and raw values are discarded.

Table C - Closed error codes and HTTP status

| Id | Codes | HTTP status and meaning |
| --- | --- | --- |
| C1 | `INVALID_JSON`, `INVALID_REQUEST`, `WINDOW_LIMIT_EXCEEDED` | 400: malformed JSON, invalid controls or window count above `max_windows_per_comparison`. |
| C2 | `ORIGIN_FORBIDDEN`, `HOST_FORBIDDEN`, `LEASE_FORBIDDEN` | 403: browser origin, disallowed host or missing/mismatched `x-idhazh-faithfulness-lease`. |
| C3 | `INPUT_TIMEOUT` | 408: body-read deadline expired. |
| C4 | `BODY_TOO_LARGE` | 413: `execution.max_request_bytes` exceeded. |
| C5 | `UNSUPPORTED_MEDIA` | 415: non-JSON media type or content encoding. |
| C6 | `QUEUE_FULL` | 429: waiting queue full; includes `Retry-After`. |
| C7 | `QUEUE_TIMEOUT`, `SERVICE_STOPPED`, `WORKER_NOT_READY` | 503: queue wait expired (`Retry-After` included) or scorer not ready. |
| C8 | `EVALUATION_TIMEOUT` | 504: `execution.request_timeout_ms` expired during primary or full scoring. |
| C9 | `MODEL_LOAD_FAILED`, `MODEL_IDENTITY_CHANGED`, `MODEL_SCORING_FAILED`, `INVALID_MODEL_OUTPUT`, `INTERNAL_ERROR` | 500: ONNX session, model identity, output validation or internal failure. |
| C10 | `CLIENT_DISCONNECTED` | No HTTP status: the caller left before delivery, and only server diagnostics carry it. |

## Authored startup settings and preparation

`config/summary-evals/faithfulness-scorer.json` (`version: "2026-12-17"`) owns
model sources, runtime bounds and window defaults. `config/hono-server.json`
owns the `faithfulness-scorer` loopback listener (`127.0.0.1:8797`). No model
commit SHAs or file digests are hardcoded in committed config. Prepared assets
and their `verified-assets.json` live under `backend/var/faithfulness-scorer/`.

Table D - Committed settings in `config/summary-evals/faithfulness-scorer.json`

| Id | Keys | Default values |
| --- | --- | --- |
| D1 | `checkpoint`, `conversion`, `foundation` | `vectara/hallucination_evaluation_model`, `FamiliarTools/HHEM-2.1-Open-onnx` and `google/flan-t5-base`. |
| D2 | `max_artifact_bytes`, `max_tokenizer_bytes`, `metadata_timeout_seconds` | `500000000` bytes, `5000000` bytes and `180` seconds. |
| D3 | `execution.threads`, `execution.max_request_bytes`, `execution.body_read_timeout_ms`, `execution.request_timeout_ms` | `2` threads, `1048576` bytes (1 MiB), `5000` ms body read, `120000` ms evaluation deadline. |
| D4 | `scoring.chunk_words`, `scoring.chunk_overlap_words`, `scoring.max_windows_per_comparison` | `5000` words, `500` overlap words, `256` windows maximum per comparison. |
| D5 | `response.hhem_full`, `response.include_window_details` | `false`, `false`. |
| D6 | `queue.capacity`, `queue.wait_timeout_ms`, `queue.retry_after_seconds` | `8` waiting slots, `60000` ms queue wait, `2` seconds `Retry-After`. |

Prepare verified local ONNX assets before starting the standalone server:

```powershell
bun install --frozen-lockfile --ignore-scripts --cwd .\services\faithfulness-scorer
bun run --cwd .\services\faithfulness-scorer prepare-assets -- --root ..\..
```

Offline contract and recorded-boundary checks in
`services/faithfulness-scorer/test/` use `tests/fixtures/hhem-evaluator/model-inputs.json`
and `model-predictions.json` without touching the network or downloading weights.

## See also

- [../how-to/run-the-gates.md#independent-typescript-packages-and-services](../how-to/run-the-gates.md#independent-typescript-packages-and-services) - offline checks.
- [../architecture/evaluation/digest-faithfulness.md](../architecture/evaluation/digest-faithfulness.md) - pure-TypeScript ONNX weight verification and digest window route.
- [../architecture/evaluation/hhem-evaluation-api.md](../architecture/evaluation/hhem-evaluation-api.md) - standalone admission, windowing and supervision.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - Zod and Pydantic schema ownership.
- [../architecture/contracts/identity.md#6-hhem-execution-and-event-identity](../architecture/contracts/identity.md#6-hhem-execution-and-event-identity) - caller, execution and event identities.
- [../how-to/run-hhem-evaluation-api.md](../how-to/run-hhem-evaluation-api.md) - manual dispatch, evidence and cleanup.
- [summary-evaluation-workflow.md](summary-evaluation-workflow.md) - `@idhazh/summary-eval` workflow caller and reporting.
