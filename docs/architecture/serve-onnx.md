# Serving an ONNX model

**Last Updated**: 2026-12-30

How does a job run an ONNX model behind the same request shape as llama-serving?

`services/serve-onnx` runs one model build from `config/models/onnx/` on the
job's own runner and answers on loopback. Transformers.js runs it on native ONNX
Runtime, CPU only, from TypeScript: the server starts one engine process that
loads the model and answers one request at a time. No Python is installed.

```mermaid
flowchart LR
  caller[Caller in the same job] -->|dated routes, loopback, lease| server[serve-onnx]
  server -->|process messages| engine[engine process]
  engine --> runtime[Transformers.js on ONNX Runtime]
  settings[config/serve-onnx settings] --> server
  build[config/models/onnx build] --> server
  hub[model hub] --> files[model files]
  files --> engine
```

## Operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| O1 | GET | `/api/2026-12-30/get-model-readiness` | Model, repository commit, each weight file's SHA-256 and size, library versions, context, threads and load time. |
| O2 | POST | `/api/2026-12-30/generate-model-completion` | One bounded, non-streaming completion. |
| O3 | POST | `/api/2026-12-30/render-model-template` | The prompt the chat template writes, without decoding. |
| O4 | POST | `/api/2026-12-30/tokenize-model-text` | A text's token ids in the loaded tokenizer. |
| O5 | GET | `/api/2026-12-30/get-onnx-schema` | The request, reply, readiness and failure schemas. |

The contracts live in
[declare-serving-contracts.ts](../../services/serve-onnx/src/declare-serving-contracts.ts);
the server and its engine process exchange the messages in
[declare-engine-messages.ts](../../services/serve-onnx/src/declare-engine-messages.ts).
Request admission, the one-at-a-time queue, failures, the request event, the
engine process and the client's transport come from
[packages/serve-model-completions](../../packages/serve-model-completions/src/create-completion-app.ts).

## Requests and replies

A completion request takes `model`, `messages`, `max_tokens`, `temperature`,
`top_p`, `top_k`, `seed`, `chat_template_kwargs`, `reasoning_budget_tokens` and a
`json_schema` response format, with llama-serving's names. Any other field is
refused with `INVALID_REQUEST`. `max_tokens` covers reasoning and answer
together. Without a `temperature` above 0 the likeliest token is taken, and
`top_p`, `top_k` and `seed` are refused.

A response schema constrains the answer token by token, through the
Transformers.js grammar package. That package refuses a string `pattern` or
`format`, so a schema that uses either is refused with `MODEL_REFUSED`. It also
accepts a stray UTF-8 continuation byte inside a string, which does not count
toward `maxLength` and leaves the string unable to close; a second processor,
[guard-reply-utf8.ts](../../services/serve-onnx/src/guard-reply-utf8.ts),
refuses any token that would split a character's bytes.

The reply has llama-serving's fields: the answer in `content`, the reasoning in
`reasoning_content`, `finish_reason` (`stop` or `length`), token counts
including `completion_tokens_details.reasoning_tokens`, and `timings`, where
`prompt_ms` runs to the first token and `predicted_ms` from the first token to
the last.

## Reasoning

A model file with a `reasoning` block states what the model writes before and
after its reasoning, and the most tokens it may spend there. Thinking is on
unless a request sets `chat_template_kwargs.enable_thinking` to false. At the
budget (`reasoning_budget_tokens`, or the file's `reasoning.tokens`) the server
writes the closing marker itself, so the answer still follows. The model's
reply template separates the reasoning from the answer. An export that ships no
reply template states `reply_start`, and the server builds one from it and the
reasoning markers.

## Choosing a model

[config/serve-onnx/settings.json](../../config/serve-onnx/settings.json) lists
the builds the server offers, the default build, the port, deadlines, size
limits and `int8_math`. Each build is a file under `config/models/onnx/` with
`device` set to `cpu`: repository, weight format, context tokens, CPU threads and
reasoning markers. Changing `default_model`, or passing `--model`, swaps the
model with no source edit; a new model is a new file and its id in `models`. The
weights are not pinned: each load reads the repository's current commit, loads
that commit and reports every weight file's SHA-256 and size. A larger export
splits its weights across several data files; the repository's `config.json`
says how many, and the loader follows it.

## 8-bit math

A 4-bit weight multiplies the text's activations in 8-bit or in 32-bit float,
and ONNX Runtime uses 8-bit only where a graph sets `accuracy_level` 4. These
exports leave it unset. With `int8_math` on, the default, the loader fetches the
graph files first and sets it on every 4-bit multiply in its cache; off, it
removes it. Only that attribute changes and the weight files are untouched, so
the graph hashes it reports differ from the repository's. 8-bit math rounds the
activations, as llama.cpp does, so answers can differ slightly from float.

## Running it

```bash
for package in packages/common-contracts packages/serve-model-completions \
  services/serve-pipeline-apis services/serve-onnx; do
  bun install --frozen-lockfile --cwd "$package"
done
bun run --no-install services/serve-onnx/src/start-serving.ts --model gemma-4-e2b-server -- <command>
```

The server loads the model, checks it with a one-token reply, then runs the
command with `IDHAZH_ONNX_SERVING_ORIGIN` and `IDHAZH_ONNX_SERVING_LEASE` set,
and stops when the command ends. A TypeScript caller uses
`createOnnxServingClient` from `@idhazh/serve-onnx/client`. Model files are
cached under `backend/var/serve-onnx/`, or under `--home`.

## Cost on a runner

Runs on GitHub `ubuntu-latest` (4 vCPU) with two CPU threads and `int8_math` on:
one machine each for Qwen and E2B, five for E4B. Download and load times are from
fresh downloads. Writing speed depends on the runner's processor.

| Build | Download | Peak memory of 16 GB | Download and load | Writing |
| --- | --- | --- | --- | --- |
| `qwen3-8-2b-server` | 1.5 GB | 3.7 GB | 14 s | 15.3-15.6 tokens/s |
| `gemma-4-e2b-server` | 3.6 GB | 5.3 GB | 32 s | 12.6-13.7 tokens/s |
| `gemma-4-e4b-server` | 5.6 GB | 7.7-10.5 GB | 31-36 s | 5.2-10.5 tokens/s |

With `int8_math` off, E4B wrote 1.3 to 2.1 times slower on the same machine.
On two machines llama.cpp, with its own 4-bit E4B file, wrote 12.6-15.9 tokens/s
against 7.9-10.5 here. A load from files already on disk peaks higher, and the
cause is not traced yet: 13 GB for E4B, and 11 GB for E2B with `int8_math` off.

The service's `node_modules` takes 567 MB.

## Safety

- The listener binds `127.0.0.1` and refuses a request with an `Origin` header,
  a foreign `Host` or a missing lease.
- The engine process receives only the environment it needs to run, never job
  secrets.
- Events carry model names, file hashes, counts and timings, never a prompt, an
  article or a reply.
- The engine's output is kept only until the model is loaded, and a failed
  request's error text is dropped, because either can quote the prompt.

## Design rationale

llama.cpp cannot read ONNX files, so ONNX models need their own server.
Transformers.js is the TypeScript library that downloads, loads and generates,
and its grammar package holds the schema; only the reasoning cap, the UTF-8
guard and the fallback reply template are written here. The server keeps
llama-serving's request and reply names so a caller can move between the two,
and stays a separate service because llama-serving's model-ownership checks
describe llama.cpp only.

The model runs in its own process: a crash in native code cannot take the
server down, and a request that runs out of time is stopped by ending the
process. The listener address lives in this service's own settings, so adding it
changed no listener map that other services share.

ONNX Runtime has no session setting that turns 8-bit math on for the 4-bit
nodes a graph already has, so the loader edits the graph. It writes only that
attribute, with the protobuf library's reader and writer: decoding and
re-encoding the whole graph would drop fields the decoder does not know, and
`onnx-proto` also brings a second, older protobuf library.

## See also

- [api-routing.md](../reference/api-routing.md#current-serve-onnx-family) - route convention.
- [model-file.md](../concepts/config/model-file.md#configmodelsonnxidjson---one-onnx-build-per-file) - the ONNX build files.
- [serve-litert.md](serve-litert.md) - the same request shape for LiteRT models.
