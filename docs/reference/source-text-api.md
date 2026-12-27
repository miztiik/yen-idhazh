# Source-text API

**Last Updated**: 2026-12-27

Which local HTTP operations clean source text, fence it for a model and check a turn marker, and what must a caller do with the answers? The rules the cleaner applies, and why it removes what it removes, belong to [the trust boundary](../architecture/sources/trust-boundary.md).

The operations run on the machine listener (`listeners.machine` in `config/hono-server.json`, loopback only), beside host sampling and task recording. Their code is the `source-text` module of `services/host-probes` (`src/source-text/`); the machine application mounts it and adds no rule of its own. Every operation calls the one cleaner in `packages/common-contracts/src/source-text/`, so a caller in any language receives the answer the planner computes in process. No code in this repository calls them today: every TypeScript caller imports the cleaner.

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

A command outside TypeScript that needs these operations runs beside a listener started around it. From the repository root, once the machine runtime is installed (the `machine-apis` workflow action installs it):

```text
bun run --no-install services/host-probes/src/api/run-listener-task.ts -- <command>
```

Two listener commands that run together contend for the committed port, so a job wraps one command at a time.

## Design rationale

The operations are served by the machine listener because every measured command already starts it. A listener of their own would add a start-and-wait step to every workflow that cleans.

The module lives in `services/host-probes` because that package owns the machine application's entry point. It imports only `packages/common-contracts` and `services/serve-pipeline-apis`, so moving it to a package of its own later is a directory move. A new package would instead change seven lockfiles and a dozen sparse-checkout lists.

The two knobs sit in `config/host-probes.json` because every harness that starts the machine listener copies a named list of config files into a scratch root; a new file would fail each harness that missed it, while this file is already on every list.

Fencing is an operation of its own so that a block is never built from text nobody cleaned: one call cleans and frames.

## See also

- [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md) - what the cleaner removes and why.
- [api-routing.md](api-routing.md) - the dated route convention and the other families.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - the listener groups and their lifetime.
- [host-probe-api.md](host-probe-api.md) - the other operations on the machine listener.
