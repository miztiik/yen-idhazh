# The model on a runner

**Last Updated**: 2026-12-29

How a pipeline selects, prepares, proves and releases the llama.cpp model it
uses. Model sources and inference settings live in the
[model preset](../concepts/config/model-file.md); the runtime itself stays a
native Linux CPU child of the TypeScript serving task.

## Each run selects the newest published CPU archive

The dependency-free `tools/select-runtime-release` reads a bounded release
listing and picks its newest published Ubuntu x64 CPU archive. It excludes
drafts, not prereleases. The listing is the only request that uses the
workflow token; redirects are refused. The existing outputs are
`llama_cpp_build` and `llama_cpp_release`. The latter carries the build,
archive name and upstream digest. The serving task refuses a selection with
no digest rather than installing an older build or accepting unverifiable
bytes.

Digest Plan seals that release and its model observation for Work. Council
observes each named source during admission and selects one build for the
cells that need serving. Standalone inference, trials and operator tools
observe their own configured selection. A shard or failed-job retry reuses
its upstream evidence, not the current release listing or a fresh model
lookup. Empty shards and model-free Council cells do not start a child.
A legacy Plan without an observation can still be read for recovery, but
new Work must start from a freshly sealed Plan.

## Observe sources once; verify bytes before use

The serving package reads one named preset and asks for metadata for its
weights and each declared companion on the mutable model channel. The
observation records the preset's digest and the ordered files' source,
revision, size and object identity. These fields are evidence for this
invocation, not future selection settings. Byte transfers use credential-free
HTTPS to the declared sources. A file that no longer matches the observation
fails as `MODEL_SOURCE_MOVED`. A fresh invocation observes again.
Linked download metadata can still carry a Git blob ID for a plain companion.
The owner verifies that ID as a Git blob; the primary GGUF still needs a
SHA-256 identity.

`.github/actions/llama-serving` admits that observation before cache restore
and verifies the named assets after restore, downloading missing ones. The
cache key covers the ordered repositories, filenames, byte counts and
content identities, plus the selected archive's identity. A preset edit or
an upstream commit with unchanged bytes does not invalidate the key. A cache
miss costs a transfer, not a different selection.

The action caches weights and the selected compressed archive, not an
executable. The owner verifies the assets again without downloading from the
model hub, bounds archive extraction and runs a private copy with its own
relative libraries. The workflow never passes a selected URL, model filename
or native arguments to the shell.

## One owner spans startup, inference and shutdown

The model's private socket comes from `model_server.base_url` in committed
`config/idhazh.json`. The API listener comes from `listeners.llama-serving`
in committed `config/hono-server.json`. Neither a caller environment nor a
scratch preset can move either address. A scratch trial can change the
selected preset and its explicitly staged settings; unchanged prompts and
other inputs are read from committed config, not copied into scratch.

The shared owner verifies the child and its listener, confirms the loaded
alias and canonical weight path, reads the slot context and runs the
workload's template and reply-shape proof before releasing its client.
Discovery and all native HTTP are behind the
[serving API](serve-pipeline-apis.md). The launched binary's own `--help`
supplies the aliases for launch-owned flags; recorded help only exercises
the parser. Presets and admitted overrides cannot change the owned model,
listener or process controls through an alternate spelling.

`run-serving-job.ts describe` emits the selection and cache inputs.
`prepare` stages assets for that exact selection. Both take `--config-root`
and optional `--models-file`; `prepare` and `run` need the admitted
`LLAMA_MODEL_OBSERVATION` and `LLAMA_CPP_RELEASE`. The `run` command takes a
trusted argv after `--`. It starts the owner, passes a private client binding
to that command and returns only after shutdown. In-process tasks use
`runAdmittedServing` to own it inside their existing machine-recording scope.
There is no background start command, PID file, process control route or
alternate inference client.

Install the shared serving package before any command that imports it,
including canary preflight and judge-case preparation. Installing it does
not download weights or start inference; an empty selection can still skip both.

The `/services/llama-serving` CloudEvents report asset, lifecycle and HTTP
request outcomes with operation context and elapsed time. They never carry
lease values, process IDs, native bodies, prompts or replies. Startup time
includes proof and is not weight-load time. Digest and Council keep their
existing [task performance records](task-performance-api.md), including the
final counters when available, after confirming the child has exited.

While a completion runs, a `llama-serving.progress` event every
`completion_progress_interval_ms` (`config/llama-serving.json`, 30 seconds)
reports the prompt tokens read and the reply tokens written so far, from the
model's slot. The read count moves once per prompt batch. The event carries no
text, so a request that times out still shows how far it got.

A model request timeout is an item result: the worker seals the item with its
failure code and continues. Shutdown is separate. If the native child ignores
SIGTERM but the owner confirms that its SIGKILL was reaped, the lifecycle event
is `stopped` with `CLEANUP_FAILED` and the completed workload is retained; after
a failed startup it is a second `failed` event with the same code. If the child
cannot be reaped, the owner fails the task so no unconfirmed process is reported
as complete.

## Design rationale

The shared TypeScript task replaced separate launchers and direct native
clients. One owner can check the child that answers, record its final
counters, and confirm it exited. Keeping per-workflow launchers would
duplicate those checks; a shared hosted server would give up job isolation.
The native inference engine did not change.

Streamed completions read server-sent events with `eventsource-parser` (MIT, no
dependencies, about 124 KB installed) on both sides of the serving API, rather
than a hand-written parser that would have to handle split lines, comments and
multi-line data. Its user is the live judge comparison log.

## See also

- [GitHub Actions workflows](github-actions.md) - dispatches and handoffs.
- [CI environment](ci-environment.md) - runner and cache limits.
- [Model boundary](../architecture/summarize/model-boundary.md) - what the template and reply proofs establish.
