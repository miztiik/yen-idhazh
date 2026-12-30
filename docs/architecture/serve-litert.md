# Serving a LiteRT model

**Last Updated**: 2026-12-30

How does a job run a LiteRT model behind the same request shape as llama-serving?

`services/serve-litert` runs one model from a preset on the job's own runner
and answers on loopback. The model runtime is the LiteRT-LM library, called
from TypeScript: the server starts one engine process that loads the library and
answers one request at a time. No Python is installed.

```mermaid
flowchart LR
  caller[Caller in the same job] -->|dated routes, loopback| server[serve-litert]
  server -->|process messages| engine[engine process]
  engine -->|C API through koffi| library[liblitert-lm.so]
  preset[config/models preset] --> server
  release[newest release with the library] --> library
  hub[model hub] --> weights[model weights]
  weights --> engine
```

## Operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| S1 | GET | `/api/2026-12-25/get-model-readiness` | Model, runtime version, weight SHA-256 and size, context, threads and load time. |
| S2 | POST | `/api/2026-12-25/generate-model-completion` | One bounded, non-streaming completion. |
| S3 | GET | `/api/2026-12-25/get-litert-schema` | The request, reply and failure schemas. |

The contracts live in
[declare-serving-contracts.ts](../../services/serve-litert/src/declare-serving-contracts.ts);
the server and its engine process exchange the messages in
[declare-engine-messages.ts](../../services/serve-litert/src/declare-engine-messages.ts).
Request admission, the one-at-a-time queue, failures, the request event and the
engine process come from
[packages/serve-model-completions](../../packages/serve-model-completions/src/create-completion-app.ts).
A completion request takes `model`, `messages`, `max_tokens`, `temperature`,
`top_p`, `top_k`, `seed` and a `json_schema` response format, with the same names
llama-serving uses. Any other field is refused with `INVALID_REQUEST`, because
the runtime would ignore it silently. A sampling control other than a zero
`temperature` needs `top_k`, because without it the runtime samples greedily.
Replies and failures parse with
llama-serving's reply and failure schemas, so a caller can move between the two.
There is no lease, rendering, tokenizing or slot inspection.

The library times decoding, so `timings.predicted_per_second` is its own decode
rate and `timings.prompt_ms` is the rest of the request: conversation setup,
grammar compilation and prefill. The reply reason is `length` when the output
reached `max_tokens` or filled the context window. A request that runs out of
time ends the engine process, and the next request starts a fresh one.

## Choosing a model

A preset under `config/models/` with a `small_model` block names the Hugging
Face repository and `.litertlm` file, the context window and the CPU threads.
Changing the preset changes the model; no source edit is needed. The weights are
not pinned: the readiness reply records the SHA-256 and byte count of what was
actually loaded. Thinking stays off: thinking tokens carry no text, so the
timings would count them as prefill.

[config/serve-litert.json](../../config/serve-litert.json) holds the port,
deadlines, size limits and where the library comes from: the release listing,
the download base, the start of the zip's name and the library's path inside it.
The newest release that ships the zip is used, not every release does, and the
library's C API version is checked when it loads. The listing is fetched data, so
only a tag and a file name of the expected shape reach a URL or a path. The
library runs on Linux x86-64; the service runs with:

```bash
bun install --frozen-lockfile --cwd packages/common-contracts
bun install --frozen-lockfile --cwd packages/serve-model-completions
bun install --frozen-lockfile --cwd services/serve-litert
bun run --no-install services/serve-litert/src/start-serving.ts --preset models/gemma-4-e2b-it-litert.json
```

It needs `unzip` to unpack the library, and Bun 1.4 or later: `koffi` can crash
earlier versions. A `GITHUB_TOKEN` in the environment only raises the release
listing's rate limit.

## Safety

- The listener binds `127.0.0.1` and refuses a request with an `Origin` header
  or a foreign `Host`.
- The engine process receives only the environment it needs to run, never job
  secrets.
- The library can print a refused request's prompt, so the engine process's
  output is kept only until the model is loaded and is then discarded. Library
  failure messages are read to name the failure and are never logged.

## Design rationale

TypeScript calls the library's C API through `koffi`, because no TypeScript
server binding for LiteRT-LM is published (its npm package runs only in a
browser on a GPU) and the Python package only loads the same library. The
binding declares only the functions one request needs.

The library runs in its own process: a crash in native code cannot take the
server down, its prompt output never reaches the job log, and a request that
runs out of time can be stopped by ending the process. One blocking call per
request is enough, because the library reports the finish reason and the
timings, so no callbacks from library threads are needed. `bun:ffi` was not
used: Bun labels it experimental.

A separate service from llama-serving keeps llama-serving's model-ownership
checks, which are specific to llama.cpp, out of a runtime they do not describe.

## See also

- [api-routing.md](../reference/api-routing.md#current-serve-litert-family) - route convention.
- [test-a-small-model.md](../how-to/test-a-small-model.md) - the hosted comparison that calls these routes.
- [model-file.md](../concepts/config/model-file.md) - the llama.cpp model presets.
