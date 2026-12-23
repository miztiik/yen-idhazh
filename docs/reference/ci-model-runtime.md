# The model on a runner

**Last Updated**: 2026-12-22

How a job gets the inference runtime and the weights, and how it proves it got
the ones it asked for. Every value here is exact: a selection, a cache key, a digest,
a flag. The workflows that use them are in
[github-actions.md](github-actions.md).

## Each run selects the newest published CPU archive

`digest.yml`, `llm-council.yml` and `idhazh-pipeline-tests.yaml` run one
llama.cpp build per run. Each checks the archive against its upstream digest, when published, before it unpacks
anything, and each goes on to download weights.
Council's TypeScript caller rebinds its admitted preset and checks the draw's
build against the draw's release selection before restoring the shared cache.
The [TypeScript serving package](../../services/llama-serving) verifies the
complete weight set on hits and misses and owns the native child. Every model
cell fetches the selected runtime archive into private scratch, even on a
hit: only the metadata
lookup carries the credential. The HTTPS byte transfer carries no credential,
and a published archive digest must match before extraction. A missing upstream
digest is logged explicitly, with the downloaded archive's SHA-256. Misses still populate
`backend/bin` with the binary and relative library links so the cache layout
stays compatible. Council executes only from a verified private extraction;
it never executes the restored binary. Its [judging task](../architecture/publishing/llm-council.md)
owns readiness, loaded identity, scoring and shutdown.
The independent `yen-ai-pipeline.yml` and `ai-pipeline-tests.yml` launchers
use the same selection mechanism and shared model-server action. Their optional
`models_file` input selects a scratch config; blank reads the committed pointer.
They no longer choose a repository, filename, quantization or server settings.

The selection is `tools/select-runtime-release`, a Bun program with no runtime
dependency, so a job can run it before it installs anything. It reads the official
release listing, bounded to its newest 20 entries, and chooses the newest
published release with an Ubuntu x64 CPU archive. Drafts and releases without that
archive are not candidates. Prereleases are not excluded: there is no separate
stable-release policy. Missing or malformed metadata fails selection with a
non-zero exit and no output; there is no fallback build. The lookup is the only
request that carries `GITHUB_TOKEN`. Its address is committed rather than read from
the environment, and a redirect is refused so the token cannot follow one.

The selecting job runs the program once and publishes its two step outputs,
`llama_cpp_build` and `llama_cpp_release`; in `digest.yml` that job is
`plan-feed-ingestion`, and the work shards, `run-model-canaries` and
`run-model-guardrails-canaries` read its job
outputs. The latter is transient JSON containing
`build`, `asset`, and nullable `sha256`, which the Python installer validates with
`RuntimeRelease` in `backend/utilities/runtime_release.py`;
`backend/tests/contracts/test_runtime_release_binding.py` holds the program's
output and that reader in step. The Council's small Zod copy validates the same
fields and build/archive relationship. Every shard and failed-job retry consumes
that same selection through existing job outputs, without repeating the metadata
lookup. A full rerun selects anew. Model-free Council selections and ordinary
offline CI do not contact upstream.

### Where the model file is read, and how many places that is

Cold jobs resolve the selected files through `backend/utilities/model_refs.py`.
Runtime callers validate the same selected entry through `idhazh.config.load`.
`backend/utilities/model_runtime.py` handles runtime install, download,
verification, server start and request projection as five verbs of one program.
Runtime selection is the TypeScript program above, not a verb.

| Verb | What it answers |
| --- | --- |
| `install-runtime` | put the handed-over selection in `backend/bin`, checking any published digest before unpacking; a missing selection is an error, never a lookup |
| `download-model-files` | fetch every file the model declares, in declared order, each proved before it counts |
| `verify-model-files` | check every declared file against its recorded digest and its declared size |
| `start-server` | start llama-server against one config root and prove the process survived |
| `describe-request` | export the validated selected alias, sampling, template variables, inline delimiters, timeout and committed destination for the independent TypeScript callers |

`describe-request` emits a transient JSON response, not another registry or a
generated schema file. The TypeScript consumer validates the few fields it uses
and preserves the declared request values. It does not accept a model name or
recipient address from the environment. The model's own runtime template still
formats chat turns; rendered Python calls derive their markers from that same
template. An invalid response fails its consumer's schema instead of supplying
invented fallback fields.

After health and identity checks, the shared model-server action runs
`backend/utilities/prove_the_entry.py` under `run-listener-task.ts`, because the check
asks the machine listener to judge the template's turn markers and, in the `digest`
scope, to clean and fence the sample text its reply check is built from
([how a command gets the listener](source-text-api.md#run-a-command-that-cleans)).
The default `runtime` scope checks the
live template and constrained decoder. Digest, its pipeline tests and retained
replays select `entry_proof: digest` to also check the chart and chat reply
formats. Both scopes derive the template once per check process. A template or
reply check failure stops the job before it reads an article, even if `/health`
passes. The reply checks are capped and give a thinking entry no room to reason,
so none waits on how long a model thinks
([why](../architecture/summarize/model-boundary.md#design-rationale)).

There is no committed runtime build, archive name or archive SHA. The metadata
lookup alone is authenticated. Installers construct the official archive URL
from the validated selection and send no token to it. Standalone summary
evaluation runs the same program once during asset preparation; an explicitly
supplied `LLAMA_CPP_RELEASE` reuses an existing selection.

Standalone Summary Eval gets the weights through the shared serving package.
Preparation reads only the named model and companions at their mutable sources.
It records each observed file identity and checks the downloaded bytes against
it. Generation reopens the same receipt and staged files, verifies their bytes,
and runs only a private extraction of the selected archive. Source changes
between observation and download stop the attempt; a new invocation observes
the source again. Neither recorded model digests nor the legacy preset's byte
fields select a weight revision in this path.

**A step spells no URL, no filename, no digest and no flag.** It passes a config
root and, where the platform will not let a program read it, a token. A value
carried from step to step is a place it could be pasted into a command, so the
programs read the model file from the config root themselves instead of
receiving its values.

What a converted caller is refused is the VALUE, not the name: a job whose stage
records which build decoded the bytes has to put `LLAMA_CPP_BUILD` in that
step's environment, and taking it from the step that published the selection reads the
one home rather than copying it.

### What the cache key holds

The weights cache key is `llm-<digest over every declared file>-<build>-v5`.
The shared action and Council compute the same format. Callers share an entry when they name the
same weights and runtime. Another judge preset has its own entry when the
declared files differ.

The digest covers `repo`, `revision`, `file` and `sha256` **per file, in
declared order** - the weights first, then every companion - with tabs between
fields and newlines between files. It does not cover a
file's `flag`, which reaches the server command line and would throw several
gigabytes away over an edit that changed no byte on disk, and it does not cover
the config root, which is how the files were found rather than part of what they
are. That last exclusion is what lets a trial dispatch reading a scratch config
restore the entry the daily run already paid to download.

**One key format is shared by every job that downloads the configured model.**

| Format | Where | Why it is its own format |
| --- | --- | --- |
| `llm-` | the shared action and Council | the entry used by each model job |
**The suffix is the manual eviction handle.** It moved to `v5` when the model
half became a digest over the whole declared set. It exists for the three things
the digest cannot see: an entry already poisoned, a llama.cpp release re-uploaded
under one tag, and a runtime-install change that alters `backend/bin`, which is
in `path:` and in no key component.

**Keep the build in the cache key.** The shared action fetches only on a cache
miss. Keyed on the weights alone, the cache froze one binary and then served a
different one the first time the entry was evicted - the instability of
following the newest release with none of its freshness, and no record on the
run of which build served the day. Runtime readings describe the binary that writes
the digest (Guardrail #10).

**The key is not a hash of the program that fetches, and that is deliberate.** A
hashed key moves when a comment moves, which throws a multi-gigabyte entry away
for an edit that changed no byte of what it holds.

The run manifest records `runtime_build` as the build the `plan-feed-ingestion` job selected
and handed to the work step, so a published day names the binary that
decoded it. A run with no recorded selection - a developer machine - records
`build-not-recorded` rather than inventing a tag.

**A miss puts the weight transfer back on the run's path.** Two things remove
it: the digest not running for 7 days, which deletes it outright; or the entry
sitting unread while newer saves push the repository past its cache limit, since
eviction takes the oldest last-access first. Either way the next run refetches
the weights and reinstalls the runtime, on the publishing path. Both rules are
in [ci-environment.md](ci-environment.md#platform-limits-that-shape-the-workflows).

#### Design rationale

The release is selected once, before the existing cache restore, rather than
independently by each shard or only on a cache miss. This makes a new published
build eligible on the next run without allowing shards or retries to disagree.
The existing build-bearing cache key and weight verification remain unchanged.
No live compatibility probe, source build or dependency installer is added.

The selection is a utility script, not a route: it holds no state and needs no
listener. It is a Bun program in its own package with no runtime dependency,
rather than a Python verb or a script inside an existing package, because some
jobs run it before they install any package. A dependency would add an install
step to those workflows, and a home in a shared package would tie that package's
checks to it. Its dev dependencies are the compiler and Bun's types that every
package carries.

**The cache key is computed inside the action, from the model file, not passed
in by the caller.**

A key a caller composed from the model's filename and revision would cost four
things. It would name two fields where the download reads a whole file set, so an
entry that gained a companion would keep its old name and restore complete with a
file missing. The action would resolve a deleted input to the empty string with
no error, so any change to those inputs could silently key every model on one
string. Two callers would have to hand over the same values and could disagree.
And the key could not be proved to describe the set the download reads, because
the two would be composed in different places from different reads.

Computed inside the action it costs the callers nothing, it is provably the set
the download reads, and the caller hands over only the build - the one half the
model file does not decide. **Reversing it costs every caller a full
re-download**, because the key string changes, and it crosses the
workflow-to-action boundary, which is why it is written down here.

### What the build accepts is recorded, not re-asked

`backend/idhazh/llm/b12359-llama-server-help.txt` is historical recorded
`--help`, packaged with the shared flag reader rather than read from test
fixtures. `server_flags.py` and Council read that named resource as alias
evidence, not a release lock. The contract test still checks every consumed
spelling; it no longer binds the fixture name to an executing build.
Recorded native replies retain their original build identities as facts.

Value-taking declarations supply aliases. Bare opposing switches remain
separate recorded keys; a group whose polarity cannot be resolved is refused.
Repeated or overlapping consumed declarations are refused instead of guessed.
No live help process, alias table or extra parser dependency is needed.

The shared serving API checks launch-owned aliases against help from its
verified binary. It reads option declarations, not wrapped descriptions.
Repeated option declarations can only add aliases the preset may not set;
they never choose an argument spelling or prevent unrelated settings loading.

## Every download fails loudly, and every weight is checked

**One function fetches bytes: `_download` in `model_runtime.py`.** It is the
only thing in the repository's model path that touches the network for a file,
so a change of transport is a change to one function.

| Clause | What it buys |
| --- | --- |
| **no request header at all** | CPython's redirect handler copies every header onto a cross-host redirect target with no host check. Both the hub and the release CDN redirect, so a bearer token added here would follow the redirect to somebody else's server. The transport test asserts that byte downloads receive only a bare address, not an authenticated request |
| `urlopen` raises on any non-2xx | that is `curl -f` for free. An HTTP error body can never be written into a weights file and then saved under a cache key |
| a socket timeout of 60 s | it bounds one blocking read. It is **not** a bound on the transfer, which is why the next two exist |
| a wall-clock deadline of 30 min per file | a shard is killed at `run.shard_timeout_minutes`, and a download that holds it to that ceiling costs the day a shard of stories |
| a throughput floor of 1 MB/s, measured over the last 30 s after the first 60 | a connection that ran at full speed and then stopped keeps a healthy average for a long time. Measuring the last window catches a stall in thirty seconds, and a socket timeout catches it never |
| 3 attempts, each from byte zero, on a reset, a short read, a timeout, a 5xx, a 408 or a 429 - **never on a 4xx** | a 4xx is the server saying the request was wrong, and asking again three times is three ways to be wrong about the same thing |
| the bytes land on a `.part` and the caller renames | `curl -o` wrote straight to the destination, so a job killed mid-transfer left half a file under the cache key for every later run to restore |

**This path has never resumed, and restarting from zero is parity rather than a
loss.** The `curl` call this replaces carried no `--continue-at`.

In the daily run a bad file is worse than a failed step, because `backend/models`
is a cache path. A rate-limited minute that wrote a page of error text where the
weights should be would be saved under the pinned key and restored by every
later run until the entry is evicted.

The digest check is what catches the other failure, a transfer that dies
mid-body. That is a 200 response, so there is nothing to retry and the file on
disk is simply short. **Every declared file is checked against its recorded
digest, after the fetch and before anything reads it, and the check reads the
declaration rather than being handed a filename** - so it cannot cover fewer
files than the cache key digested. **No check carries an `if:`.** The fetch step
is skipped on a cache hit, and a restored entry is the one case where nobody
watched the bytes arrive.

| Workflow and job | Weights | Digest read from |
| --- | --- | --- |
| every job on the shared download | whatever its config root declares | that root's own `models.summarizer.sha256` and each companion's, read by `verify-model-files` |

The workflow declarations are not covered by automated file-content tests.
When changing a caller, check its use of the shared download action against this
document and the application-level model-reference tests. **The shared runtime
is the boundary**, because the download is a program now and a workflow that
calls it names no host.

The declared weight size is read from `byte_count` in the active model file
named by `config/idhazh.json` (`models_file`).

### The digest settles the bytes, and the declared size settles the document

A digest says the file on disk is the file the entry named. It says nothing
about whether the entry is internally consistent, so **every check also compares
the file's size against the entry's own `byte_count`**, for the weights and for
each companion. An entry that declares no size skips the check, because that is
an entry nobody has fetched yet rather than an entry that disagrees with itself.

Both checks are inside one verb now, so there is no second place for one of
them to be missing from.

### Healthy says a server replied, not which weights replied

Every server start across the workflows **asks `GET /v1/models` before work
continues**: the shared action's start, which the daily run's workers, the
council's shards and the pipeline tests' runners all go through.

The alias comes from the same config the server's flags came from, never from a
second copy, so the two cannot disagree (Guardrail #6). The test is discovery-
based rather than a list: every step whose script waits on `/health` must also
name `/v1/models`, so a step added later is held to the rule whether or not
anybody remembered it.

## One place writes a production model ref, and it is config

`config/models/<name>.json` holds `models.summarizer`, and `config/idhazh.json`
says which of those files is active through `models_file`. The workflows that
load weights follow the model reference instead of repeating a model
repository, weights filename or publisher name.

Changing the active model is one edit to config, and the cache key follows the
configured files.

### Every download names a commit

Each ref carries a `revision`, and every fetch path uses it. A branch hands back
whatever was uploaded last, so the bytes can move under a config that still
records the old `sha256`; the run would then fail a check nobody had changed.

The revision is inside the weights cache key for the same reason the build is.
The fetch step runs only on a cache miss, so a key that cannot tell two uploads
of one filename apart would hold a repinned config on a hit whose bytes fail the
check on every run until the entry expires.

**Every value the reader publishes passes a closed grammar before it is
written**, because each one is substituted straight into a shell command
downstream and nothing after that point can stop a value carrying a space, a
quote or a newline. "One bare word" was the old rule and it refused whitespace
and nothing else, so `../../x.gguf`, `x.gguf$(id)` and a branch name in place of
a commit all passed it.

| Value | Rule |
| --- | --- |
| `repo` | `<account>/<name>`, each starting alphanumeric, then letters, digits, `.`, `_`, `-` |
| `revision` | 40 lowercase hex characters - a commit, never a branch |
| the weights `file` | one path segment ending `.gguf` |
| a companion `file` | the same segment rule without the suffix - it may be a projector, an adapter or a vocoder |
| `sha256`, weights and every companion | 64 lowercase hex characters, required, no exception |
| `id` | a slug, held equal to `SLUG_PATTERN` in the contracts |
| `quantisation` | letters, digits, `.`, `_`, `-` |
| `byte_count` | empty, or a positive whole number |
| `flag` | empty, or one or two leading dashes then a flag name. One dash is legal: llama.cpp's short form for a draft model is `-md` |
| every emitted value, last | empty, or printable ASCII with no space. Empty is legal for exactly `flag` and `byte_count` |

The backstop is a character class rather than `str.isprintable()`, which admits
a combining accent and DIVISION SLASH - either of which builds a hub URL that is
not the one a reviewer read.

A refusal names four things in this order: the models file, where in it, the
rule in plain words, and the offending value. Never the regex.

## The preset supplies the flags, and one config value says the port

Digest and pipeline tests build the native server command through
`server_argv` in `backend/idhazh/llm/server.py`. It takes the validated entry
from the selected preset and applies the [preset retirement rule](../concepts/config/model-file.md)
before returning a command. The asset reader and inference clients do not
make that decision. Council validates the same retirement rule and projects
the committed preset and admitted overrides into native arguments. Workflows
select a preset rather than spelling its flags.

These workflows reach the server through `.github/actions/model-server`, which
carries the whole block - cache, fetch, digest check, start, health probe - so
the start call itself is written once for both
([github-actions.md](github-actions.md)).

There used to be a second renderer, `backend/utilities/llama_server_argv.py`,
and it existed for exactly one reason. Both `digest.yml` inference jobs ran
`Start the model` before `Install`, so `pip install -e.` had not run and the
package was not importable yet. `Install` now runs one step earlier, straight
after `setup-python`, and the copy is gone. Moving a step within a job is the
same work in a different position, so no wall-clock claim is made for it
(Guardrail #10).

**The port lives inside `model_server.base_url`, and a workflow declares only
where its own probes ask.** It was nine literals in `digest.yml`, then one
`env: LLAMA_PORT` per workflow, and since 2026-09-23 it is one committed config
value (Guardrail #6). The server command reads the port
back out of the config root the job runs under, and every stage posts to that
same address, so the server and its client cannot end up on different ports.
What a workflow still names is `env: MODEL_SERVER_PROBE`, the loopback address
every `/health`, `/v1/models`, `/props` and `/metrics` probe reads - a probe is
a curl against a server that job just started on that runner. Jobs using a
scratch config root must pass the address explicitly. A test holds
that declaration against the committed address. The probe address decides
nothing about the words, so `idhazh.fingerprint` has nothing to classify and the
run's recorded inputs do not move.

## See also

- [github-actions.md](github-actions.md) - which workflows exist, when each runs, and what each does.
- [ci-environment.md](ci-environment.md) - the platform behaviour behind the cache and download limits, and who owns the cache size limit.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #2 on the runner budget these pins have to fit.
