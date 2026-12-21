# How the local TypeScript HHEM API owns scoring

**Last Updated**: 2026-12-17

How `services/faithfulness-scorer` scores supplied source and summary text over
loopback HTTP without loading the Python PyTorch/Transformers stack or blocking
health checks. The [API reference](../../reference/hhem-evaluation-api.md) owns
its `2026-12-17` fields, limits and error codes;
[digest faithfulness](digest-faithfulness.md) owns ONNX weight verification and
the `2026-12-16` single-window digest route.

## Admission and deadlines

One Bun/Hono process (`services/faithfulness-scorer`) binds the `faithfulness-scorer`
loopback listener (`127.0.0.1:8797` in `config/hono-server.json`) after verifying
its local ONNX graph and tokenizer against `backend/var/faithfulness-scorer/verified-assets.json`.
Every route requires the configured loopback `Host`, rejects browser `Origin`
headers and redirects, enforces the startup-generated `x-idhazh-faithfulness-lease`
header, and sets `Cache-Control: no-store`. Health (`GET /api/2026-12-17/get-faithfulness-health`)
answers immediately without waiting behind active inference.

Document evaluation (`POST /api/2026-12-17/evaluate-faithfulness`) reserves
bounded queue capacity before reading input. Body size (`execution.max_request_bytes`)
and the absolute body-read deadline (`execution.body_read_timeout_ms`) apply to
both declared and streamed bodies. Invalid UTF-8, compressed encodings,
malformed JSON and invalid controls return structured `EvaluateFaithfulnessResult`
error responses without echoing caller text.

Both primary and optional full-source window plans are checked against
`scoring.max_windows_per_comparison` before inference starts. Promotion from the
waiting queue releases the reservation and starts one `execution.request_timeout_ms`
deadline across primary and full comparisons.

## Windows and completed scores

`planFaithfulnessWindows` splits source text on whitespace. A source no longer
than `chunk_words` is passed with its exact original whitespace preserved.
Longer sources use `chunk_words`-sized word ranges joined with single spaces,
stepping by `chunk_words - chunk_overlap_words`. When the final regular step
stops short of the end, one final full-size window is anchored at the end so no
words are truncated or dropped. The comparison score is the maximum finite score
across all planned windows.

Primary scoring finishes before full scoring starts. Full scoring requires an
explicit `full_source_text` when `hhem_full` is enabled. When `full_source_text`
is byte-identical to `source_text`, the service reuses the completed primary
score (`full_reused_primary: true`) with zero extra inference calls. A failure
during full scoring preserves the completed primary score as `status: "partial"`
with HTTP `500` or `504`.

## Model loading and supervision

`scripts/prepare-assets.ts` downloads the official checkpoint (`model.safetensors`),
ONNX graph (`model.onnx`) and foundation tokenizer (`tokenizer.json`), verifies
every tensor in pure TypeScript (`verify-faithfulness-weights.ts`), and writes
`backend/var/faithfulness-scorer/verified-assets.json`. No commit or file hashes
are hardcoded in `config/summary-evals/faithfulness-scorer.json`.

`superviseFaithfulnessScorer` (`src/supervise-faithfulness-scorer.ts`) launches
the scorer under `@idhazh/serve-pipeline-apis`, verifies Hono readiness and
`GET /api/2026-12-17/get-faithfulness-health` (`pid`, `service_instance_id`,
`FaithfulnessModelIdentity`), hands a typed `FaithfulnessEvaluatorBinding` to
the caller (`@idhazh/summary-eval`), awaits in-flight request settlement, reaps
the owned child on exit, and records `hono-server-faithfulness-scorer.json`.

## Private diagnostics

Public responses, health payloads and stderr CloudEvents
(`source: "/services/faithfulness-scorer"`) are body-free. Validation projection
discards raw input values and unknown property names. Receiving W3C
`traceparent` and canonical `tracestate` headers propagate into child spans and
response headers.

## Design rationale

Unifying standalone document-level HHEM evaluation and digest window scoring in
`services/faithfulness-scorer` eliminates duplicate Python PyTorch HHEM model
downloads, worker pipes and service code while keeping identical window
planning, partial-primary retention and recorded score parity (`< 1e-6` against
`tests/fixtures/hhem-evaluator/model-predictions.json`).

## See also

- [digest-faithfulness.md](digest-faithfulness.md) - pure-TypeScript ONNX weight verification and digest window route.
- [../../reference/hhem-evaluation-api.md](../../reference/hhem-evaluation-api.md) - `2026-12-17` request, result, health and settings fields.
- [../../reference/summary-evaluation-workflow.md](../../reference/summary-evaluation-workflow.md) - `@idhazh/summary-eval` workflow orchestration.
- [../contracts/identity.md#6-hhem-execution-and-event-identity](../contracts/identity.md#6-hhem-execution-and-event-identity) - execution and event identities.
