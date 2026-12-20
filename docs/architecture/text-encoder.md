# How one job obtains verified text vectors

**Last Updated**: 2026-12-20

The job-local text encoder turns ordered text into bounded vectors. It does
not own article identity, clustering, publication, or saved vectors.
It is separate from the [browser search encoder](publishing/the-on-device-encoder-and-its-vectors.md),
whose model the package's second, optional process [serves to Python callers](#the-search-encoder).

## Install and prepare

The native service uses the shared Bun/Hono host and strict Zod contracts.
Its lockfile pins Transformers.js and the native ONNX Runtime addon for
CPU execution. The service adds no runtime or bytes to the published site.
The verified files are about 1.12 GB, including the text graph, weights
and tokenizer; no image or audio weights are downloaded.
See the [native gates](../how-to/run-the-gates.md#native-text-encoder) for the
installation and checks.

`config/text-encoder/settings.json` selects the default preset. The
[text-only FP32 preset](../../config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json)
pins the export revision, runtime versions, dimensions, context, thread count,
prefix and SHA-256 of every file the loader needs. Preparation downloads
only the FP32 graph, its separate weight file, and the named config and
tokenizer files. It stages verified bytes atomically; the listener checks the
manifest again and loads from disk only. The loader follows the
[Transformers.js text-only example](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX#2-selective-encoder-loading)
with [native CPU execution](https://huggingface.co/docs/transformers.js/en/tutorials/node).
It never loads media encoders, another precision, or hosted inference.

From the repository root:

```bash
bun run services/text-encoder/scripts/prepare-assets.ts
bun run services/text-encoder/src/run-text-encoder-task.ts --help
```

Table A - Operator flags

| Id | Flag | Default and effect |
| --- | --- | --- |
| A1 | `--root` | Current checkout directory. Relative paths resolve from this root. |
| A2 | `--settings` | `config/text-encoder/settings.json`. Alternate settings must stay under that config directory. |
| A3 | `--preset` | The settings' `default_preset_file`. A cluster invocation must select its recipe's preset. |
| A4 | `--assets` | `backend/var/text-encoder/<preset_sha256>`. An explicit run-local directory must stay under `backend/var/`. Prepare it before serving. |
| A5 | `--recording-context` | Task-only; absent means no ledger writes. A trusted launch names one UTC accounting day and a private state root. |
| A6 | `--help`, `-- COMMAND ...` | Help does no work. The task requires one trusted command after `--`; use `bun run ... -- -- COMMAND` to pass that delimiter to the script. The command receives `--encoder-binding` and the path to a private startup file. |

Unknown, duplicate and missing-value flags fail. Text and work bounds and
diagnostic level live in encoder settings; address and supervision live in
the [shared listener map](../reference/serve-pipeline-apis.md#listener-authority).
Neither the model nor the destination can be selected by a request.

## Request and process behavior

The [route reference](../reference/api-routing.md#current-text-encoder-family)
owns the dated paths. The API requires a private lease, rejects browser
origins and foreign hosts, and returns uncached responses. It accepts one
bounded request at a time. It counts the exact prefix and special tokens on
the full unpadded input, refuses text that does not fit, and never truncates.
Reserved media tokens are treated as text-only inputs, not attachments.
An admitted input gets one forward and a normalized, finite vector. The
reply retains order and includes the actual export/preset identity and
reconciled work counts.

The listener also mounts `/api/2026-12-11/verify-story-pairs`
(`declare-verifier-contracts.ts`, `load-verifier-model.ts`,
`verify-story-pairs.ts`) for bounded Stage-2 sequence-pair event verification.
The committed `config/text-encoder/settings.json` leaves
`verifier_preset_file` null. It can explicitly select the pinned FP32
cross-encoder preset at
`config/text-encoder/presets/ms-marco-minilm-l6-v2-onnx-fp32.json` (about 91.7
MB total across graph, weights and tokenizer, `logit_1way` head, `max_tokens:
512`, `max_verify_work_tokens: 98304`). When `verifier_preset_file` is `null`,
or when an isolated draw-only root stages only the primary encoder without the
verifier preset or directory, the route returns HTTP 200 with `status:
"unavailable"` and zero forwards without marking the encoder failed; tampered or
partial verifier bytes still fail startup when the verifier is selected. With
the verified local ONNX sequence-classification preset active,
`verifyStoryPairs` tokenizes both
`(left, right)` and `(right, left)` without truncation (`context_exceeded` when
either exceeds `max_tokens`, `budget_exhausted` past pair or time caps), maps
bidirectional probabilities to `same_event`, `different_event` or
`insufficient_evidence` with exact-substring evidence quotes, and emits
`text-encoder.verify` CloudEvents containing counts and timings only. No
previous routes or alternate model are served.

The cluster recipe preserves the full 8,192-token cap including the prefix
and special tokens. The cluster caller batches complete texts within the
default encoder's committed work and serialized byte limits; it never
breaks one input into pieces.

The supervisor verifies the private readiness nonce and PID and the native
health identity before launching the caller. Only a verified loopback
binding crosses to the caller. A disconnected caller does not release a busy
model. Closing the parent pipe stops admissions, drains native work and
disposes the model. Forced cleanup is a failure and targets only the owned
child. The private binding is removed after use.

## Logs and Task Performance

Native CloudEvents carry trace context, typed refusals, measured work and
lifecycle outcomes to shared stderr and owned server evidence. They never
carry articles, vector values, leases or raw native diagnostics. `DEBUG`
adds asset verification diagnostics; required receipts remain at every level.

A trusted task uses the [machine recorder](../reference/task-performance-api.md)
to file one `encode-texts` terminal result for its UTC accounting day. It
reconciles tokens from successful forwards and counts actual attempted
forwards and inference time. If enabled, Host Probes samples the verified
child, not the caller. Unknown resources remain null. Failed recording is
reported and never creates a success receipt. The receipt does not publish
state or authorize a release.

## The search encoder

The search encoder is a second process in this package. It serves 384-wide
vectors from the int8 MiniLM the browser also loads, so a Python caller can write
and measure search vectors from the weights a reader's tab queries them with. It is
optional: the text encoder above stays required, and a failure here stops
neither it nor a shard. It writes no vector; the caller publishes.

It starts from committed files alone. `config/text-encoder/search-settings.json`
holds its bounds, `classification_encoding` in `config/idhazh.json` names the
model, its files and their digests, and the model's own `config.json` caps a
request's `max_tokens`. The bounds in `search-settings.json` are estimates, not
measurements of this process: they copy the text encoder's request bounds (texts,
characters, body, response and lease sizes) and the faithfulness scorer's request
timeout, and a measured run moves them in the file with no source edit. At start the
process hashes every file the digest map
names; a missing or changed file stops the start. The browser's copy of those
digests, `assist.model_digests` in the same file, is a second list of the same
hashes; the process refuses to start when the two lists differ, so a reader's tab
and the pipeline cannot read different weights. One list in place of two would
change the config contract (Level 5). It records the weights digest
and the runtime versions (Bun, Transformers.js, ONNX Runtime) in its identity and
never refuses a start over a version: the lockfile fixes the installed release, and how far a
version moves a vector is measured. [The standing reading](../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md)
takes that measurement, and is re-run when `services/text-encoder/bun.lock` changes.

Table B - What a vector depends on

| Id | Rule | Why |
| --- | --- | --- |
| B1 | One sequence per forward pass, never padded or batched | The graph is dynamically quantised and reads its activation scale from the tensor it is given, so a neighbour or a pad token would move the vector. |
| B2 | One intra-op thread, one inter-op thread, sequential execution, the CPU provider named, the graph level from settings (`all`) | Float addition is not associative, so the thread count picks the answer. `all` is the arithmetic the committed vectors were written with. |
| B3 | A text past the request's cap is cut at the cap and still ends in `[SEP]` | The library's truncation drops the closing separator that every committed vector's tokens end with. The loader restores it, and refuses a tokenizer whose own length limit is below the model's. |
| B4 | The library's mean pooling over the attention mask, then L2 normalisation | The pooling and normalisation the committed config names; any other value stops the start. |

Requests wait in a first-in first-out queue. One runs, up to
`max_queued_requests` more wait in arrival order, and any further request is
refused `BUSY`. The body is read and checked before a request takes a place,
and a request that has one no longer idles out. A caller that leaves while it is
sending or waiting is released at once, and closing the listener refuses the
waiting requests as `BUSY`; a caller that leaves while running does not free the
model. An empty text and a text past `max_text_chars` are skipped in-band; no other
valid input is refused. A failed encoding marks the process failed.

Events are `search-encoder.lifecycle` (`started`, `verifying-assets` at the `DEBUG`
level, `ready` with the identity, load time and resident memory, `stopped` with
resident memory, `failed`) and `search-encoder.request` (work counts, queue wait
and typed refusals). They never carry text, vectors, leases or paths, and there is
no Task Performance receipt of its own. For a work shard, the process sits
outside the measured command, but the command's wait for vectors remains in its
elapsed time. Read from the `ready` and `stopped` events of nine digest work
shards from five runs on `ubuntu-latest` runners on 2026-12-19, the process
loaded in 270 to 1,301 ms (median 393 ms) and held 219 to 243 MB resident when
ready and 206 to 254 MB at stop, under 2% of a runner's 16 GB. Nine readings
support no threshold.

`bun run --cwd services/text-encoder test:search-model` proves the committed model
loads and answers; the [native gates](../how-to/run-the-gates.md#native-text-encoder)
list the rest. `bun run services/text-encoder/test/serve-search-encoder.ts` serves
the same application on an ephemeral port for a caller's tests and prints one JSON
line with its origin, its lease and the binding a caller would receive.

### Running a command under it

`src/run-search-encoder-task.ts` runs one command beside a verified search encoder: it
starts the process, hands the command its binding through the environment and stops the
process when the command ends. From the repository root:

```bash
bun run services/text-encoder/src/run-search-encoder-task.ts [--allow-unencoded] -- COMMAND [ARGS]
```

Without the flag, `bun run` needs its own delimiter first (`-- -- COMMAND`), as for the
text encoder's task above.

Each digest work shard and planted-canary runner gets one search process through
the [shared work runtime](../reference/github-actions.md#content-refresh).
Pipeline-test shards on one runner share its process and bounded queue. A local
work command can use the wrapper above; without it the worker uses phrase tags
alone.

Digest assembly and Recovery use `--allow-unencoded` when creating fragments.
They can publish without new search vectors. A named repair, full canary-day
generation or retrieval quality measurement uses the strict wrapper. Membership
measurement and canary metadata commands do not encode.

The binding is JSON in `IDHAZH_SEARCH_ENCODER_BINDING`: the lease, what the vectors are
(model, width, pooling, normalization, weights digest, graph level, runtime versions) and
the limits a request must stay within (`max_texts`, `max_tokens`, `request_timeout_ms`,
`max_response_bytes`). It carries no address, so article text can go only where a committed
value sends it: a caller takes the address from `listeners["search-encoder"]` in
`config/hono-server.json` and sends the lease with every request. Every child the command
starts inherits the binding, and a command that already carries one is refused.

Before the command runs, the wrapper hashes the committed model files, waits for the
process to report ready and accepts it only if its health route reports the committed
identity; the runtime versions are the process's own to report. The wrapper's exit code is
the command's, except after an interruption (SIGINT or SIGTERM): that stops the command
first, never runs it unencoded and returns 130 or 143. When the command ends, or the
wrapper is interrupted, the process is closed through its private pipe and killed only if
it outlasts the shared drain wait; a command that ignores a stop signal is killed after the
shared forced-exit wait
([listener waits](../reference/serve-pipeline-apis.md#listener-authority)). The run's server
evidence and log are written under `backend/var/search-encoder`.

What a missing encoder costs depends on the caller, so the flag is opt-in. Without
`--allow-unencoded`, a process that cannot start, or one lost while the command runs, fails
the run, and a command that has not started never starts: a backfill, a pipeline test or a
canary-day build must not pass while doing less. With it, a process that cannot start
makes the wrapper run the command once without the variable and write one
`search-encoder.lifecycle` `failed` event of its own (`STARTUP_FAILED`; the process may
have written its own as well). A process lost while the command runs lets the command
finish, and the wrapper writes one `TASK_FAILED` event and returns the command's own
exit code. A command is tried once: one that has already run is never run again, and
one that could not be started fails the run with one `TASK_FAILED` event.

### Calling it from TypeScript

The package exports `superviseSearchEncoder` and `requestSearchVectors` for an
owned native caller. The supervisor gives the caller its verified binding; the
client reads the listener from committed config, checks the binding against the
committed model and limits, and verifies the returned identity and vector count.
Requests are bounded and cancellable. An unavailable encoder or skipped text
raises `SearchVectorsUnavailable`; invalid settings or an identity mismatch
remain errors, not an optional degradation.

The caller supplies its operation context, and the client sends a distinct
child context for each HTTP batch. The optional `onMatchedResponseContext`
callback receives the receiver's context once per successful batch only when
its trace ID matches the request and its span ID differs. The duration ends
with the bounded body read, before JSON or schema parsing. Missing, invalid
or mismatched response context is not counted as an observation.

### Calling it from Python

`backend/idhazh/ask_search_encoder.py` is Python's whole side of the exchange.
`SearchEncoderClient(max_tokens=...)` takes the address from `listeners["search-encoder"]`
in `config/hono-server.json` and the lease, identity and limits from the binding in the
environment; no environment value can name another address. Its `encode(texts)` is the
`Encoder` protocol: one unit vector per text, in order, and a batch past the binding's
`max_texts` goes in several requests. The cap is the caller's: `assist.max_tokens` for
search vectors, the vector backfill and the retrieval tool, and
`classification_encoding.max_tokens` for article tags. The work shard uses the
client for [article tags](../concepts/classification.md#label-decisions-for-prepared-shards).

Everything that goes wrong with the process raises `SearchEncoderError`, a `RuntimeError`,
so a caller that treats a `ValueError` as bad input never takes a missing process for a bad
article: no binding in the environment (raised at the first nonempty `encode`, not when the
client is built), a refusal (named by its code), a skipped text (one skipped text fails its whole
call, because callers rely on one vector per input), no answer within
`request_timeout_ms`, an answer past `max_response_bytes`, and an answer that is not the
declared shape or holds another count than the texts. A step no summary needs catches it
and drops itself ([principles](../concepts/principles.md)).

Strict callers use `require_binding()` before doing work that might not call
`encode`, including a named repair of a complete day. An empty encode does not
check a binding.

Our own side fails differently. Building the client raises `ValueError`, outside any such
step, when the committed config cannot be read, when a binding is present but is not the
copied shape, when its `weights_sha256` is not the committed digest
(`classification_encoding.model_digests` for `model_file`), or when the cap is outside 3 to
the binding's `limits.max_tokens`.

`backend/idhazh/contracts/search_encoder_binding.py` is the Python copy of the TypeScript
shapes: the binding in full, and the answer and a refusal as the fields Python reads.
`backend/tests/contracts/test_search_encoder_binding.py` holds it in step. It asks a real
listener for the schema the Zod contracts generate and compares the field sets, then the
vocabularies, patterns and bounds, the protocol names, and the identity a live process
reports. `backend/tests/test_search_encoder_client.py` runs the client against that real
process on the committed model; the
[native gates](../how-to/run-the-gates.md#select-local-checks-and-let-ci-verify-the-change)
say how the tests start it.

### Reading its token ids

The route answers a count for each text and never its ids. `scripts/read-search-token-ids.ts`
takes one request body on stdin, runs the loader the route calls over its texts at its cap and
prints the ids it reads together with the identity it loaded. A caller that compares those ids
with another tokenizer's compares that identity with the running process's first, so ids from
another model, graph level or library cannot pass for the process's.
[The standing reading](../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md)
asks it, and holds the service's ids against the reader's tokenizer and its vectors and
retrieval against the committed bytes; `backend/utilities/measure_encoder_parity.py` is its
instrument.

## Design rationale

Paired CPU benchmarks on 2026-12-15 (Windows x64, Bun 1.3.13, `onnxruntime-node`
1.30.0, 4 intra-op threads) across 18 real multi-outlet and false-merge pairs
from the 2026-12-13 through 2026-12-15 digests favored
`cross-encoder/ms-marco-MiniLM-L6-v2` (`91.0 MB` FP32 weights, `139.5 ms/pair`
over 30 forwards) over `cross-encoder/nli-deberta-v3-xsmall` (`284.2 MB` FP32,
`401.8 ms/pair`) and `cross-encoder/quora-distilroberta-base` (`328.6 MB` FP32,
`401.1 ms/pair`). Standard MNLI entails only when every detail in the hypothesis
follows from the premise, so multi-outlet breaking reports with updated casualty
counts or distinct outlet sentences scored `< 0.04` entailment (`0.99`
contradiction on `13` vs `11` casualties; `5/5` false splits under
non-entailment cutoffs), and `quora-distilroberta-base` scored `< 0.01` on
3 of 8 true breaking events. `ms-marco-MiniLM-L6-v2` scored `0.971` to `0.9998`
bidirectional mean probability on 16 of 18 true pairs (`>= 0.620` on all 18,
`0/18` false splits at `binary_different_max: 0.42`) while rejecting cross-event
summit and hub leaks (`0.049` to `0.326 <= 0.42`), cutting weight download by
`68.0%` (`91.0 MB` vs `284.2 MB`) and pair latency by `65.3%` (`139.5 ms` vs
`401.8 ms`) so 160 pairs fit inside the 25-second Stage-2 cap.

Those measurements compared verifier scorers; they did not establish that the
verifier was necessary. Its former veto and rescue of close calls were not
isolated from the stricter event-anchor and diameter checks in #2473. The
verifier therefore remains available but is not selected by default. To roll it
back in, restore both selections together: set `verification.mode` to
`"enforce"` in `config/cluster-stories/presets/initial.json` and set
`verifier_preset_file` to
`"config/text-encoder/presets/ms-marco-minilm-l6-v2-onnx-fp32.json"` in
`config/text-encoder/settings.json`. Normal preparation stages the selected
verifier assets. This rollback can change borderline joins; identical
membership is not implied.

The search encoder is its own process, not a route family of the text encoder,
because the two differ in kind: the text encoder is required and about 1.12 GB,
search is optional and 23 MB, and one application with one failure latch would
let an optional failure stop clustering. It runs on Transformers.js, as the
package already does and as the browser's reader does, so the tokenizer is the
reader's library and not a second implementation; the loader owns the one place
that library differs from the tokenizer that wrote the first committed vectors, the closing
separator under truncation.
Over 1Dec to 17Dec, 4,128 of the 8,058 embedded items (51.2%) are cut by the
256-token cap, and 51.9% reach it, so leaving that difference would read a
different token sequence for each cut item. (Counted on 2026-12-19 from the
`embeddings.vectors` of `frontend/public/digest/2026/12/01/digest.json` to
`17/digest.json`, tokenizing each item's `title. summary` with the committed
tokenizer and no truncation.) A full queue refuses and a short wait queues: a
refusal followed by the caller dropping the step would make which articles get
semantic tags depend on timing.

The binding travels in the environment and not as an appended `--encoder-binding`
file, as the text encoder's task passes it: an appended argument reaches only the
launcher, so every Python entry point behind it would have to strip the argument and
every child it starts would need the path. The wrapper is its own file and not a preset
of the text encoder's task, because a preset would tie the optional process to the
required one's recording, startup and health shape. A command is never run twice: one
that has already produced output cannot be assumed safe to repeat.

The Python client compares the process's weights digest with the committed digest when
it is built, and not at the first request. The first request runs inside an optional
step, which records whatever it raises once and drops the step, so a disagreement about
which model is serving would read as "no vectors today" and stop nothing. A missing
binding is the opposite case, an optional process that is not there, so it raises at the
first request, inside the step. The copy of the binding is closed, because both sides must
agree on all of it; the copy of an answer holds only the fields Python reads, so the
TypeScript owner can add one without breaking a caller.

## See also

- [cluster-stories.md](cluster-stories.md) - how Digest and Council use the vectors.
- [../reference/api-routing.md](../reference/api-routing.md#current-text-encoder-family) - dated encoder operations.
- [../reference/api-routing.md](../reference/api-routing.md#current-search-encoder-family) - dated search-encoder operations.
- [publishing/the-on-device-encoder-and-its-vectors.md](publishing/the-on-device-encoder-and-its-vectors.md) - why a search vector must depend on its own text alone.
