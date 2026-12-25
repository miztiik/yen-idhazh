# Source-text API

**Last Updated**: 2026-12-17

Which local HTTP operations clean source text, fence it for a model and check a turn marker, and what must a caller do with the answers? The rules the cleaner applies, and why it removes what it removes, belong to [the trust boundary](../architecture/sources/trust-boundary.md).

The operations run on the machine listener (`listeners.machine` in `config/hono-server.json`, loopback only), beside host sampling and task recording. Their code is the `source-text` module of `services/host-probes` (`src/source-text/`); the machine application mounts it and adds no rule of its own. Every operation calls the one cleaner in `packages/common-contracts/src/source-text/`, so a caller in any language receives the answer the planner computes in process. Python reaches it through `backend/idhazh/sanitize.py` ([below](#the-python-caller)).

## Operations

Table A - Source-text operations

| Id | Method | Path | Request | Answer |
| --- | --- | --- | --- | --- |
| A1 | POST | `/api/2026-12-14/clean-source-text` | `{ "text": string }` | `{ "text": string }`: the text with invisible characters, chat-control tokens, encoded blobs and addresses removed |
| A2 | POST | `/api/2026-12-14/fence-source-text` | `{ "text": string }` | `{ "block": string }`: the cleaned text between the two fence markers, built by the one function that hands source text to a model |
| A3 | POST | `/api/2026-12-14/check-turn-marker` | `{ "marker": string }` | `{ "reason": string or null }`: null when an article that wrote this rendered marker whole would lose it, else the sentence saying why it would survive |
| A4 | GET | `/api/2026-12-14/get-source-text-declaration` | none | the cleaner's identity, both fence markers, both placeholders and the limits below |

Matching is exact, including the absence of a trailing slash. The request and answer shapes are declared once, as strict zod objects, in `services/host-probes/src/source-text/declare-source-text-api.ts`; a missing or extra field is a refusal, and a JSON Schema derives from them on demand with `z.toJSONSchema`. A string is any JavaScript string: a caller whose JSON encoder escapes a lone surrogate (the default of most encoders) gets it back unchanged.

## Refusals

Table B - Refusals

| Id | Status | Code | When |
| --- | --- | --- | --- |
| B1 | 400 | `SOURCE_TEXT_INVALID_REQUEST` | The body is not JSON, is not `application/json`, has the wrong shape or an extra field, or carries a browser `Origin` header |
| B2 | 413 | `SOURCE_TEXT_BODY_TOO_LARGE` | The body is over `max_request_bytes` but under the listener's own cap |
| B3 | 404 | `NOT_FOUND` | Any other path |
| B4 | 405 | `METHOD_NOT_ALLOWED` | The wrong method; the `Allow` header names the right one |

A refusal body is `{ "code": ... }` and nothing else, so text a stranger wrote cannot come back inside one. An unexpected failure is the shared listener's `API_OPERATION_FAILED` (HTTP 500). The listener's own body cap is the largest any mounted route asks for, so a body over the source-text bound is cut off by the listener with an empty 413 before a handler reads it; a caller treats every non-200 answer as a failed call.

## Limits

`config/host-probes.json` keeps two knobs under `source_text`, beside the listener's existing request bound:

| Id | Knob | Meaning |
| --- | --- | --- |
| C1 | `max_request_bytes` | The largest JSON request body any operation reads. It is at least six times `extract.max_body_bytes` in `config/idhazh.json`, because JSON writes a control character as six bytes; a test holds that relation. |
| C2 | `request_timeout_seconds` | How long a caller waits for one answer before it counts the call as failed. |

Every other route on the listener keeps its own, smaller bound in its handler. Cleaning time grows in proportion to the text (about 0.15 s per MiB measured on a developer machine), so the wait is for the largest accepted text, not for a hostile shape.

## Identity

A4 declares the cleaner's identity: `idhazh-sanitizer-4-` followed by the first 16 hex digits of a SHA-256 over the implementation files of the `source-text` module. Any edit to those files changes it. The planner stamps it on every article, the canary rows record it as `sanitizer_version`, and a caller that records which cleaner ran records this string. A reader compares it and never parses it, so a stamp written by an earlier build stays readable as an opaque label.

## What a caller does

A caller that cannot reach the listener, is refused, or gets no answer in time fails the call. It never continues with the text uncleaned, and it never falls back to a rule of its own: a second copy of the rules is a second cleaner that can drift.

## The Python caller

`backend/idhazh/sanitize.py` is Python's door: `sanitize`, `untrusted_block`, `why_a_forged_turn_would_survive` and `sanitizer_version` are one call each to A1, A2, A3 and A4, made by `backend/idhazh/source_text_client.py`. The client reads the listener's address from `listeners.machine` in `config/hono-server.json` and its two bounds from `source_text` above; an environment value never moves the address. It opens one connection per call with `http.client`, bounds the answer, sends the text as ASCII-escaped JSON so a lone surrogate arrives intact, and raises `SourceTextError` for any failed call. The error is a `RuntimeError` and not a `ValueError`, because a validator that cleans text and the callers that treat a `ValueError` as bad input would otherwise take a missing listener for a bad article. Its message names the operation and the cause and never carries text that was sent.

Python keeps two constants of its own, the link and blob placeholders, because production code names them, and a small copy of the limits. `backend/tests/contracts/test_source_text_binding.py` asks a real listener for the placeholders, the limits, each route and the identity, and fails when either side moves. The Python tests start the real routes once per pytest worker, on an ephemeral port (`services/host-probes/test/serve-source-text-api.ts`), so no test cleans by anything but the cleaner.

### Run a command that cleans

A command that reaches a cleaning call needs the listener, and the listener is started around the command rather than by it. From the repository root, once the machine runtime is installed (the `machine-apis` workflow action installs it):

```text
bun run --no-install services/host-probes/src/api/run-listener-task.ts -- python3 backend/utilities/build_reference_dataset.py split --extractor <reader identity>
```

Table D - How each kind of command gets the listener

| Id | Command | How it gets the listener |
| --- | --- | --- |
| D1 | Native Work, its planted canaries and the pipeline trial shards | The shared native cleaner runs in process. Scheduled Work starts the machine listener for measurement, not to clean text. |
| D2 | The Digest entry proof and retained replay | Native Work uses the same in-process cleaner as its item requests. |
| D3 | The summary-evaluation generation phase | Its own supervised machine listener, started before the phase reads the model's turn markers. |
| D4 | A utility run by hand, such as `build_reference_dataset.py split` or `label_queue.py` | `run-listener-task.ts` as above. |
| D5 | The canary day's build, which draws charts: the browser specs, the canary mode of the frontend check runner, and the `site` job's logic tests | `frontend/scripts/backend-listener.ts` puts `run-listener-task.ts` around `build_canary_day.py`; the `site` job installs the machine runtime. |
| D6 | The Python tests | The per-worker listener above, selected by the test fixtures and never by the environment. |

Without a listener a Python caller fails at its first cleaning call and names the launcher. Two listener commands that run together contend for the committed port, so a job wraps one command at a time.

## Design rationale

The operations are served by the machine listener because every measured command already starts it. A listener of their own would add a start-and-wait step to every workflow that cleans.

The module lives in `services/host-probes` because that package owns the machine application's entry point. It imports only `packages/common-contracts` and `services/serve-pipeline-apis`, so moving it to a package of its own later is a directory move. A new package would instead change seven lockfiles and a dozen sparse-checkout lists.

The two knobs sit in `config/host-probes.json` because every harness that starts the machine listener copies a named list of config files into a scratch root; a new file would fail each harness that missed it, while this file is already on every list.

Fencing is an operation of its own so that a block is never built from text nobody cleaned: one call cleans and frames.

The Python client uses the standard library's `http.client` and keeps no dependency, because it makes one small request and an HTTP library would add install time and a proxy setting to read for nothing it needs. The cost is a connection per call: 15 ms to open one against 0.8 ms for a request on a reused one, measured on a Windows development machine, and an estimated ten to forty calls per item on a worker, so a call is a small part of the minutes a model spends on an item. A reused connection would need reconnect and retry logic, because the listener closes an idle connection after 30 seconds, and that is a retry policy for a saving nobody measured. There is no batch route for the same reason; a measurement that put the calls above about 2% of a stage's time would be the reason to add one.

The client does not reuse the measured-recording client in `idhazh.telemetry`: importing that package from the sanitizer is a cycle, because the package imports the census, which imports the sanitizer, and that client takes its address from the environment where this one may take it only from committed config.

## See also

- [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md) - what the cleaner removes and why.
- [api-routing.md](api-routing.md) - the dated route convention and the other families.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - the listener groups and their lifetime.
- [host-probe-api.md](host-probe-api.md) - the other operations on the machine listener.
