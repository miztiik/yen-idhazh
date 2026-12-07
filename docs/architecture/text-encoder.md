# How one job obtains verified text vectors

**Last Updated**: 2026-12-07

The text encoder turns ordered text into bounded, verified vectors without
owning article identity, clustering, publication or retained state.

## One startup preset

`services/text-encoder/` is an independent CPython 3.12 package using
[the existing local API host](local-api-host.md). The manifest and frozen lock
keep its inference dependencies separate from the main backend.
The listener reads `config/text-encoder/settings.json`; the launching job
supplies one schema-validated preset and its prepared asset directory.
Requests cannot change any of them.

`config/text-encoder/presets/embeddinggemma-2.json` declares the text-only
contender's revision, prefix, vector width, context cap, CPU thread count,
runtime versions and the finite asset manifest. Its revision and prefix come
from `config/encoder-comparison.json`; artifact sizes and SHA-256 hashes come
from the existing archive runner's `config/story-runner.json`. Startup checks
every named asset and rejects a
runtime-version mismatch before advertising readiness. It never downloads
weights while serving a request and never enables remote model code.

`scripts/prepare_artifacts.py` prepares only that manifest at its pinned
revision and verifies the result. The model directory is a run intermediate,
not a committed artifact. Install the `gemma` extra with
`uv sync --frozen --extra gemma` before preparing those assets.
Neither preparation nor this service activates a live caller.

The `minilm-replay.json` preset uses the existing checked-in quantized model
and tokenizer solely as a replay control. Install `--extra replay` for its
native ONNX runtime. It is explicitly selected by tests, not a production
fallback. Search and the current scheduled path keep their existing code.

## Admission and output

The [route reference](../reference/api-routing.md#current-text-encoder-family)
names the three operations. Requests contain only `texts`, an ordered JSON
array. Unknown fields and non-string values are refused.

The body reader enforces byte and absolute read-time bounds before JSON
validation. An excessive text count refuses the request. Empty text and an
individual character-limit violation yield a typed skip at that position.
For every remaining position, the native tokenizer counts the configured
prefix and its special tokens with padding and truncation disabled.
The pinned text-only model supports 8,192 tokens including that overhead,
up from the previous preset's 2,048-token cap. Each fitting text is one
complete forward. The cluster caller splits requests by their worst-case
token work and actual serialized size, never by breaking a text into pieces.
Text over the preset's cap yields `TOKEN_LIMIT`; text exceeding the remaining
request work budget yields `WORK_LIMIT`. Neither is shortened to fit.

Each admitted text executes one unpadded native forward. Mean pooling for the
replay control and the contender's native pooling produce normalized, finite,
nonzero vectors of the declared width. Replies preserve input positions and
include the complete startup identity. The client checks that identity and
the result count again; no vector cache or file is written.

Successful work reports actual nonpadding input tokens, successful text count,
forward count, native inference time, whole-request wall time and skips.
Failed forwards report attempted forwards and elapsed inference cost separately
from successful text and token counts. Refused work is not successful work.
Response bytes and the client's absolute exchange deadline are bounded too.

## Private process lifetime

`own_encoder` launches one child with a fresh private lease. Every route
requires that lease, including health and schema; it is never returned in a
body or event. Readiness compares the child PID and complete preset identity.
On Windows an isolated interpreter may sit behind a virtualenv redirector;
the check accepts only that redirector's direct interpreter child, not an
arbitrary descendant or another listener. Browser origins and foreign hosts
are refused by the existing host before body access. All responses are
`Cache-Control: no-store`, and redirects are never adopted.

Only one request is admitted at a time. An outstanding body or forward does
not create a queue; another request receives `BUSY`. Cancellation does not
release the reservation while a native forward is still running.
The private stdin pipe signals shutdown when the job closes it, including
when the job process disappears. There is no additional HTTP shutdown route.
The job waits within the configured shutdown deadline, kills only its own
child if necessary and reports forced or failed cleanup as failure. An
operation failure and a cleanup failure are both retained. Graceful exit and
forced process reaping have separate validated deadlines; Windows cleanup
stops the verified interpreter as well as its redirector.

## Events and compatibility

Native CloudEvents contain only lifecycle phase, typed error code, work
counts and timings, UTC time and native trace metadata. They are validated
before standard-library logging writes the serialized event to stderr.
Article text, vectors, input identifiers, the lease, asset paths and raw
model errors are absent. The existing host propagates one receiving trace
through each request without a telemetry exporter.

The child reserves a separate event writer before inference startup and routes
raw Python and native file-descriptor diagnostics away from the public stream.
This includes import-time device discovery notices that native verbosity controls
cannot prevent. Startup, forward and cleanup exceptions still fail through typed
events; suppressing their raw diagnostic text does not turn failure into success.

The first native payload and config family has date-stamped schema metadata
and changelog entries. No earlier encoder payload family is accepted as an
alias. This addition does not change any existing persisted reader.

## Dependency cost

FastAPI, Pydantic, Uvicorn and native trace parsing are reused through
`local_api_host`; no second listener implementation is introduced.
The optional contender stack uses the mature sentence-transformers and CPU
tensor runtime, paying their download and model-memory cost only in a job
that selects that extra. The pinned processor imports vision helpers at
startup, so the `gemma` extra includes `transformers[vision]` and TorchVision
from the same CPU wheel index as Torch. This adds wheel downloads to the
Gemma install but does not enable image or audio inference.
The replay extra uses the already-committed model through ONNX Runtime
rather than downloading a second control.
The small native process-inspection wheel benefits verified Windows child
identity. These dependencies add no bytes or runtime service to the site.

## Design rationale

Separating text vectors from event membership keeps model loading and its
failure budget in one job-local process. A fixed verified preset prevents a
request from changing the model or destination. Exact tokenizer admission
avoids calling a trimmed input a complete encoding; one forward per admitted
position also makes successful tokens and model calls directly reconcilable.

## Checks

From `services/text-encoder/`, run `uv lock --locked`, then
`uv sync --frozen --extra replay`. The native checks are
`uv run --frozen --extra replay ruff check .`,
`uv run --frozen --extra replay mypy src` and
`uv run --frozen --extra replay pytest tests/test_api.py`.
CI executes the same real Uvicorn exchange on Linux. Replay checks verify
transport, admission and cleanup. To check Gemma startup, install
`--extra gemma`, prepare the pinned assets and use `own_encoder` to encode a
short text and stop the child. A startup check does not qualify the recipe
for live use.
