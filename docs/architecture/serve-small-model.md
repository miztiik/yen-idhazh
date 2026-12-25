# Serving a small local model

**Last Updated**: 2026-12-24

How does a job run a small model behind the same request shape as llama-serving?

`services/serve-small-model` runs one model from a preset on the job's own
runner and answers on loopback. The model runtime is LiteRT-LM: the job installs
it, the service starts `litert-lm serve` as a child, and every reply carries the
timings the runtime does not report.

```mermaid
flowchart LR
  caller[Caller in the same job] -->|dated routes, loopback| server[serve-small-model]
  server -->|engine stream, loopback| engine[litert-lm serve child]
  preset[config/models preset] --> server
  engine --> weights[Hugging Face weights]
```

## Operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| S1 | GET | `/api/2026-12-24/get-model-readiness` | Model, runtime version, weight SHA-256 and size, context, threads and load time. |
| S2 | POST | `/api/2026-12-24/generate-model-completion` | One bounded, non-streaming completion. |
| S3 | GET | `/api/2026-12-24/get-small-model-schema` | The request, reply and failure schemas. |

The contracts live in
[declare-serving-contracts.ts](../../services/serve-small-model/src/declare-serving-contracts.ts).
A completion request takes `model`, `messages`, `max_tokens`, `temperature`,
`top_p`, `top_k`, `seed` and a `json_schema` response format, with the same names
llama-serving uses. Any other field is refused with `INVALID_REQUEST`, because
the runtime would ignore it silently. A sampling control other than a zero
`temperature` needs `top_k`, because without it the runtime samples greedily.
Replies and failures parse with
llama-serving's reply and failure schemas, so a caller can move between the two.
There is no lease, rendering, tokenizing or slot inspection.

`timings.prompt_ms` runs from the request to the first text, so it includes
conversation setup and grammar compilation as well as prefill.
`timings.predicted_per_second` covers every token after the first. The reply
reason is `length` when the output reached `max_tokens`.

## Choosing a model

A preset under `config/models/` with a `small_model` block names the Hugging
Face repository and `.litertlm` file, the context window and the CPU threads.
Changing the preset changes the model; no source edit is needed. The weights are
not pinned: the readiness reply records the SHA-256 and byte count of what was
actually loaded. Thinking stays off: thinking tokens carry no text, so the
timings would count them as prefill.

[config/serve-small-model.json](../../config/serve-small-model.json) holds the
ports, deadlines, size limits and the runtime package to install. The service
runs with:

```bash
uv tool install litert-lm
bun install --frozen-lockfile --cwd packages/common-contracts
bun install --frozen-lockfile --cwd services/serve-small-model
bun run --no-install services/serve-small-model/src/start-serving.ts --preset models/gemma-4-e2b-it-litert.json
```

## Safety

- The listener binds `127.0.0.1` and refuses a request with an `Origin` header
  or a foreign `Host`.
- The runtime child receives only the environment it needs to run, never job
  secrets.
- The runtime prints a refused request's prompt to its own output, so that
  output is kept only until the server answers and is then discarded.

## Design rationale

The service wraps the runtime's own OpenAI-shaped server instead of binding its
C library from TypeScript. LiteRT-LM publishes no TypeScript server binding (its
npm package runs in a browser on WebGPU), and its Python server already does
constrained decoding, so hand-written C bindings would duplicate a maintained
library. A separate service from llama-serving keeps llama-serving's
model-ownership checks, which are specific to llama.cpp, out of a runtime they
do not describe.

## See also

- [api-routing.md](../reference/api-routing.md#current-small-model-family) - route convention.
- [test-a-small-model.md](../how-to/test-a-small-model.md) - the hosted comparison that calls these routes.
- [model-file.md](../concepts/config/model-file.md) - the llama.cpp model presets.
- [what-still-runs-in-python.md](what-still-runs-in-python.md) - the Python the project still depends on.
