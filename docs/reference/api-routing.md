# First-party API routing

**Last Updated**: 2026-12-27

How this repository names HTTP operations and distinguishes them from an
upstream native protocol. Each API's native contracts own its payloads;
this page owns the shared route convention.

## Dated verb-noun operations

Every first-party operation uses `/api/{YYYY-MM-DD}/{verb-noun-operation}`.
The date is a declared protocol constant, never the request date or a value
computed from the clock. Operation names are lowercase, hyphen-separated and
start with a verb: `evaluate-faithfulness`, `evaluate-summary-unieval` and
`get-summary-evaluator-schema` are examples. Health and schema operations
follow the same convention; framework defaults are not exceptions.

A breaking HTTP change advances the affected route family. Its writers,
real clients, readiness probes, OpenAPI and tests switch together.
Retired paths return HTTP 404, without permanent aliases or redirects.
Matching is exact, including the absence of a trailing slash. Wrong methods
retain the owning handler's existing refusal; a route change does not change
method dispatch.

HTTP route dates, application payload schema dates, scoring schema dates,
package release versions and external protocol versions are separate
identities. A new URL does not change score fields, calculations,
CloudEvents `specversion`, event identity or historical recording bytes.
Each changed payload family follows its own declared compatibility rule.

## Current evaluator family

The standalone Python `summary-evaluator` HTTP protocol uses the fixed date
`2026-11-05` for UniEval scoring, health and OpenAPI schema routes on
`127.0.0.1:3011`. Its constants live in
`services/summary_evaluator/src/summary_evaluator/shared/contracts/api_paths.py`
and `unieval/unieval_router.py`. Standalone HHEM faithfulness evaluation lives
in the separate TypeScript `faithfulness-scorer` family below (Table O).

Table A - Evaluator operations

| Id | Method | Path | Availability |
| --- | --- | --- | --- |
| A1 | POST | `/api/2026-11-05/evaluate-summary-unieval` | Only with UniEval enabled. |
| A2 | GET | `/api/2026-11-05/get-unieval-health` | Only with UniEval enabled. |
| A3 | GET | `/api/2026-11-05/get-summary-evaluator-health` | Always registered; HTTP 200 requires UniEval to be ready. |
| A4 | GET | `/api/2026-11-05/get-summary-evaluator-schema` | Always registered; no interactive documentation UI. |

The application and diagnostic-event schemas are `2026-12-17`, UniEval's health
schema remains `2026-11-04`, its request schema is `2026-11-08`, and its result
schema is `2026-11-09`. The evaluator serves no HHEM or coverage route; those
paths return HTTP 404 without aliases or redirects.
The [application reference](summary-evaluator-api.md) owns strict live
validation, `2026-11-08` and `2026-11-07` settings readers, local refusals and
listener settings.

## Current generator family

The independent generator uses the same fixed HTTP date, `2026-11-05`.
Its constants live in `services/summary-generator/src/api/api-paths.ts`.
Its payload date is separately `2026-11-06`.

Table B - Generator operations

| Id | Method | Path | Availability |
| --- | --- | --- | --- |
| B1 | POST | `/api/2026-11-05/generate-summary` | Prepared text and an optional complete system-prompt override. |
| B2 | GET | `/api/2026-11-05/get-summary-generator-health` | Process/configuration availability, without machine or model-readiness claims. |

The former `/api/summarize`, `/health` and `/api/diagnostics` operations are
removed, not redirected. The [generator reference](summary-generator-api.md)
owns input/result validation, safe refusals and its independent listener.

## Current host and shared family

Host operations and shared process health use the version dates below.
Their exported constants remain the caller authority in
`services/host-fingerprints/src/api/server.ts`,
`services/host-probes/src/api/server.ts`,
`services/task-performance/src/record-task-performance-route.ts` and
`services/serve-pipeline-apis/src/declare-api-identity.ts` (re-exported by
`api-startup.ts`). Shared hosting mounts the
same native handlers; it does not wrap their payloads or select another module
from a request.

Table C - Host and shared operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| C1 | POST | `/api/2026-11-26/capture-host-fingerprint` | Capture and persist the hardware-only row for the admitted runner, or return the configured disabled result. |
| C2 | GET | `/api/2026-11-05/get-host-fingerprint-health` | Read the fingerprint instrument's enablement without capture or writes. |
| C3 | GET | `/api/2026-11-05/sample-host` | One native CPU/RAM sampling interval. |
| C4 | POST | `/api/2026-11-05/start-task-profile` | Start a profile for the supplied PID and kernel start ticks. |
| C5 | POST | `/api/2026-11-05/stop-task-profile` | Close or read the retained result for its genuine profile handle. |
| C6 | POST | `/api/2026-11-05/measure-cache-latency` | Run the configured optional cache instrument, without a task handle. |
| C7 | GET | `/api/2026-11-05/get-api-health` | Read the exact shared process identity, not a native module's readiness. |
| C8 | POST | `/api/2026-12-10/record-task-performance` | File [one completed measurement](task-performance-api.md#record), with or without a resource profile. |

The old host operations and unversioned shared `/health` return HTTP 404,
without aliases or redirects. Native host operations retain HTTP 405 and
`Allow` for wrong methods. Shared health retains its existing POST fallback
to native dispatch, which returns HTTP 404 rather than process identity.
The HTTP date does not restamp hardware, task-profile, cache or event schemas,
change measurements or rewrite recordings. Planner and delivery operations
remain separate native route families.

Shared readiness still compares the private nonce, spawned PID, configured
port, group, modules and enablement with the uncached HTTP identity, then runs
the selected module's additional native checks. Each process advertises only
its selected module; machine operations remain one group on their configured
listener and are absent from planning. Its
[listener reference](serve-pipeline-apis.md) owns lifetime and cleanup.
The [hardware reference](host-metrics.md), [profile reference](host-probe-api.md)
and [cache reference](host-cache-probes.md) own measurements and payloads.

## Current planner and delivery family

Planning and delivery reuse the fixed `PLANNER_API_PREFIX`, `/api/2026-11-07`,
from `packages/common-contracts/src/version.ts`. Their named suffix maps,
`PLANNER_API_PATHS` and `DELIVERY_API_PATHS`, live in
`packages/common-contracts/src/declare-feed-api-paths.ts`.
Routers mount suffixes beneath the prefix; callers append the prefix and suffix
once. These are protocol constants, not a runtime date or destination registry.

Table D - Planner and delivery operations

| Id | Method | Path | Native work |
| --- | --- | --- | --- |
| D1 | GET | `/api/2026-11-07/get-feed-planner-health` | Planner availability and captured native identity. |
| D2 | POST | `/api/2026-11-07/plan-feed-ingestion` | Complete planning, report capture and collection release. |
| D3 | POST | `/api/2026-11-07/fetch-document` | Bounded acquisition with explicit byte-cutoff evidence. |
| D4 | POST | `/api/2026-11-07/parse-document` | Consume one held fetch and report prepared article word limits. |
| D5 | POST | `/api/2026-11-07/start-feed-collection` | Capture one collection's execution and inputs. |
| D6 | POST | `/api/2026-11-07/check-feed-collection` | Inspect an ambiguous startup outcome without granting ownership. |
| D7 | POST | `/api/2026-11-07/complete-feed-collection` | Settle required work and expose its completed parsed result. |
| D8 | POST | `/api/2026-11-07/cancel-feed-collection` | Abort and drain owned work while retaining completed partial evidence. |
| D9 | POST | `/api/2026-11-07/finalize-feed-collection` | Capture settled status, failures and timings without releasing references. |
| D10 | POST | `/api/2026-11-07/release-feed-collection` | Release finalized execution state after dependent reads. |
| D11 | POST | `/api/2026-11-07/update-feed-health` | Record or summarize the current operation's health. |
| D12 | POST | `/api/2026-11-07/select-articles` | Select completed input; the existing suffix is unchanged. |
| D13 | POST | `/api/2026-11-07/partition-articles` | Assign selected work; the existing suffix is unchanged. |
| D14 | POST | `/api/2026-11-07/persist-selected-articles` | Write selected metadata and text; the existing suffix is unchanged. |
| D15 | GET | `/api/2026-11-07/get-data-delivery-health` | Captured native delivery identity, independent of planner health. |
| D16 | POST | `/api/2026-11-07/persist-data` | Existing verified metadata adapter and atomic safe delivery. |

The required nullable `body_limit` and article `word_limit` response fields use
this current route family. Previous dated routes return HTTP 404; current
writers and clients validate the fields explicitly, without response defaults.

The former suffixes `health`, `plan`, `fetch`, `parse`, `collections` and its
`exists`, `complete`, `cancel`, `finalize` and `release` children,
`feed-health-state` and `safe-persist-data` return HTTP 404.
GET on POST-only operations and POST on native health retain HTTP 404.
Hono's existing HEAD handling for health is unchanged.
Planning and delivery do not mount one another's native health operation.
The native readiness reader selects health by startup group after the separate
shared process check; captured nonce, PID, port, group, module enablement and
planner execution controls still have to match.

HTTP names do not change saved `safe_persist_data`, the `feed-health-state`
ledger, failure-operation values, schema dates, receipts or recording bytes.
The [operator API reference](../architecture/sources/feed-operator-api.md)
owns document/reference lifetime, collection order, failure retention and
delivery validation. The
[runner reference](../architecture/sources/feed-plan-runner.md)
owns the real stage HTTP composition and its supervised clients.

## Current text-analysis family

The independent Python spaCy service uses the fixed HTTP date
`2026-11-08`. Its constants live in
`services/text_analysis/spacy/src/text_analysis/declare_api_contracts.py`.

Table E - Text-analysis operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| E1 | POST | `/api/2026-11-08/run-ner-spacy` | Extract the selected ordered raw or compact English features. |
| E2 | GET | `/api/2026-11-08/get-spacy-health` | Read configured capacity, resolved language defaults and applicable term limits without loading a model. |
| E3 | GET | `/api/2026-11-08/get-spacy-schema` | Read the current native OpenAPI document without an interactive UI. |

The current settings and changed native definitions use `2026-11-09`;
unchanged raw/event definitions and retained evidence keep their own metadata.
The package release, spaCy version and model versions are separate identities.
The former `2026-11-07` analysis, health and schema paths return 404 without
aliases or redirects. Wrong methods retain `Allow`.
The [text-analysis reference](text-analysis-api.md) owns request, result,
feature-error, health and event fields.

## Current GLiNER2 family

The independent local GLiNER2 provider uses the fixed creation date
`2026-11-08`. Its constants live in
`services/text_analysis/gliner/src/gliner_api/declare_api_contracts.py`.
Model selection and caller-defined label vocabulary do not change this family.

Table F - GLiNER2 operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| F1 | POST | `/api/2026-11-08/analyze-text-gliner` | Direct native schema-driven extraction |
| F2 | GET | `/api/2026-11-08/get-gliner-health` | Actual loaded-provider availability |
| F3 | GET | `/api/2026-11-08/get-gliner-schema` | Native OpenAPI without an interactive UI |

Unknown and trailing-slash paths return 404. Wrong methods retain 405 and
`Allow`; there are no permanent aliases. The
[GLiNER reference](gliner-api.md) owns strict payloads, model settings,
safe refusals and diagnostics.

## Current Top stories family

The native TypeScript Top stories service (`services/top-stories`) runs under
the `top-stories` listener group. Each operation's dated path is declared in
`services/top-stories/src/declare-api-paths.ts`.

Table G - Top stories operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| G1 | POST | `/api/2026-12-08/select-top-stories` | Select the day's leading stories from ranked candidates, including candidates with no section. |
| G2 | GET | `/api/2026-12-05/get-top-stories-health` | Read configured operational request and item/cluster limits without emitting a work event. |

Unknown and trailing-slash paths return HTTP 404 without redirects. Wrong
methods return HTTP 405 with `Allow`. Operational bounds live in
`config/top-stories.json`; listener host and port live exclusively in
`config/hono-server.json`. The [listener reference](serve-pipeline-apis.md)
owns the `top-stories` group's owned-child lifetime and diagnostics.

## Current model-guardrails family

The native TypeScript model-guardrails service (`services/model-guardrails`)
uses dated routes under the `guardrails` listener group. Its path constants
live in `services/model-guardrails/src/api-paths.ts`.

Table H - Model-guardrails operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| H1 | POST | `/api/2026-12-05/run-model-canaries` | Run committed polluted-input canaries against local `llama-server` and persist raw `canary-runs` Parquet output. |
| H2 | POST | `/api/2026-12-07/judge-model-canaries` | Run the configured known-answer self-checks and grade only pending canaries from the requested `run_id` into standalone `canary-verdicts` output. |
| H3 | GET | `/api/2026-12-05/get-model-guardrails-health` | Read configured canary suite version, count, and ledger status without starting a model call. |
| H4 | POST | `/api/2026-12-06/judge-prepared-model-canary-shard` | Judge one verified Council slice and return its outcome and measured verdict bytes without publishing. |
| H5 | GET | `/api/2026-12-11/get-canaries` | Pick the planted canaries for one `run_id`, those without a result today first ([pick order](../architecture/summarize/model-guardrails-planted-canaries.md#route-get-canaries)): `{canary_id, rss_url}` plus pool coverage counts. Never returns article text. |
| H6 | POST | `/api/2026-12-11/persist-canary-results` | Write one `canary-runs` row per picked canary from what the planner and worker left on disk, and return outcome counts and file receipts. Standalone only, and mounted only when the listener starts with a `canary_results` scope. |

H5 and H6 take a run id and case ids, never a path or text; H6 reads roots fixed
at listener start. A standalone listener always mounts H5, and H6 only when its
startup carries a `canary_results` scope; a prepared listener mounts neither. Their
typed errors are `{ code, error }` with
`METHOD_NOT_ALLOWED`, `INVALID_REQUEST`, `UNKNOWN_CANARY`,
`CANARY_ADDRESS_UNAVAILABLE`, `GET_CANARIES_FAILED` and
`PERSIST_CANARY_RESULTS_FAILED`. The
[planted-canaries page](../architecture/summarize/model-guardrails-planted-canaries.md)
owns their contracts and the files H6 reads.

H2 logs its validated input and terminal outcome without a request flag.
H1 and H2 return transient `exchanges` only to the run and attempt scoped at
startup by the [standalone workflow](../architecture/summarize/model-guardrails-canaries.md#nightly-cross-family-council-judge).
The workflow renders them in both GitHub job summaries without changing
either ledger.

Prepared mode mounts H3 and H4, not the standalone writers. H4 accepts
only the admitted run, attempt, revision, judge, UTC day, shard index/width and
preparation receipt hash. An optional `remaining_ms` can shorten the private
deadline. The response echoes the cell, reports calibration and model costs,
and describes at most one verdict file by size and digest; it does not return
or accept filesystem paths. A child accepts at most one scoring request.

Unknown, trailing-slash, and retired paths return HTTP 404 without redirects.
The retired paths are `/api/2026-12-05/judge-model-canaries`,
`/api/2026-12-06/judge-model-canaries`,
`/api/2026-12-05/persist-data`, and `/api/2026-12-05/get-data-delivery-health`.
Wrong methods return HTTP 405 with `Allow`. Fixed-text canary inputs live in
`config/model-guardrails-canaries.json` and planted pages under
`config/canaries/model-guardrails/`; listener host and port (`127.0.0.1:8791`)
live in `config/hono-server.json`. See
[model-guardrails-canaries.md](../architecture/summarize/model-guardrails-canaries.md)
and
[model-guardrails-planted-canaries.md](../architecture/summarize/model-guardrails-planted-canaries.md).

## Current standardized data-delivery family

The reusable native TypeScript data-delivery service (`services/data-delivery`)
uses the fixed HTTP date `2026-12-06` under the `delivery` listener group
(`127.0.0.1:8789`). Its path constants live in
`services/data-delivery/src/declare-api-paths.ts`.

Table I - Standardized data-delivery operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| I1 | POST | `/api/2026-12-06/persist-data` | Commit caller-verified files from startup-pinned `source_root` within startup-pinned `permitted_paths` via `@idhazh/data-delivery`. |
| I2 | GET | `/api/2026-12-06/get-data-delivery-health` | Read captured native delivery identity and startup-pinned permissions without running Git. |

Unknown and trailing-slash paths return HTTP 404 without redirects. Wrong
methods return HTTP 405 with `Allow`. Operational request and control bounds
live in `config/data-delivery-service.json`; committer identity lives in
`config/data-delivery.json`; push-retry policy lives in `config/push-retry.json`.
The feed planner's dedicated `2026-11-07` delivery adapter in Table D remains
separate.

## Current corpus family

The native scratch-only corpus service (`services/harvest-corpus`) uses
`/api/2026-12-06` on the isolated `corpus` listener. Constants live in
`services/harvest-corpus/src/create-corpus-app.ts`.

Table J - Corpus operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| J1 | POST | `/api/2026-12-06/prepare-corpus-update` | Select articles from one startup-owned batch and prepare the update in scratch. |
| J2 | POST | `/api/2026-12-06/harvest-corpus` | Compatibility alias for J1; shares its single admission. |
| J3 | GET | `/api/2026-12-06/get-corpus-health` | Read process and admission state. |
| J4 | GET | `/api/2026-12-06/get-corpus-schema` | Read generated native request and result schemas. |

Exact paths, 405 method refusals, one-work-request admission and
the dedicated bounds are described in [harvest-corpus-api.md](harvest-corpus-api.md).

## Current text-encoder family

The independent job-local text encoder uses the fixed HTTP date `2026-12-08`
for vector encoding, health and schema. Its native route constants and strict
schemas live in `services/text-encoder/src/declare-encoder-contracts.ts`.
The previous encoder route family returns 404 without an alias. The retired
`/api/2026-12-11/verify-story-pairs` route is not served.

Table K - Text-encoder operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| K1 | POST | `/api/2026-12-08/encode-texts` | Ordered text only; one finite vector or typed skip per position. |
| K2 | GET | `/api/2026-12-08/get-text-encoder-health` | Native PID, readiness and the locked startup encoder identity. |
| K3 | GET | `/api/2026-12-08/get-text-encoder-schema` | OpenAPI derived from the native Zod schemas; no interactive UI. |

All three require the private job lease and return uncached responses.
Browser origins, foreign hosts, redirects and per-request model or purpose
selection are refused. The encoder does not cluster stories or persist vectors;
existing publication and search paths are unchanged.
The [encoder reference](../architecture/text-encoder.md) owns verified assets,
actual-token admission, work accounting and child cleanup.

## Current Content Similarity family

The `similarity-judge` listener serves only the Council operation in
`services/content-similarity-judge`. It does not expose model controls or the
standalone Guardrails operations.

Table L - Prepared Content Similarity operation

| ID | Method | Route | Purpose |
| --- | --- | --- | --- |
| L1 | POST | `/api/2026-12-06/score-prepared-similarity-shard` | Score the admitted draw slice and return its outcome, costs, and measured verdict and instrument file bytes. |

The caller starts one owned child with the admitted model observation, exact
preparation digest, cell identity, output slots, and deadline. The request
echoes the cell and digest and can only shorten the remaining time. It cannot
choose files, pass summaries, select another model, or grant publication
rights. The scorer reads the prepared draw and its bounded published-day
window. It sends role messages through the leased serving API; the owned
model renders its template and tokenizes the result. One admitted request is
attempted once, including on an ambiguous reply. The collector still owns
threshold review and publication.

## Current cluster-stories family

The independent job-local cluster service uses the fixed HTTP date `2026-12-06`
for its base membership, draw, health and schema operations and `2026-12-10`
for story-day preparation. Bun owns the routes and schemas under
`services/cluster-stories/src/`. Digest and Recovery call `assemble-story-day`
under the Publisher's `ownStoryServices` scope, which owns `text-encoder`, `top-stories` and
`cluster-stories`. Council calls the separate draw route from Bun.

Table M - Cluster-stories operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| M1 | POST | `/api/2026-12-06/cluster-stories` | Complete guarded membership, lead signals and caller-bound candidate UUID changes. |
| M2 | POST | `/api/2026-12-06/draw-story-pairs` | The existing bounded canonical draw, histogram and sampling provenance; no complete pair pool. |
| M3 | GET | `/api/2026-12-06/get-cluster-stories-health` | Native PID, readiness and the pinned recipe/encoder identity. |
| M4 | GET | `/api/2026-12-06/get-cluster-stories-schema` | Native dated OpenAPI, without an interactive documentation UI. |
| M5 | POST | `/api/2026-12-10/assemble-story-day` | Read committed Git-base state, compute guarded membership, project reader fields, request Top stories leads and settle candidate UUID state. |
| M6 | POST | `/api/2026-12-10/record-story-clusters` | Persist or reuse the verified `story-clusters` Parquet file bound to the exact digest and return its receipt. |

All six require a private job lease and return uncached responses. The
[cluster reference](../architecture/cluster-stories.md) owns execution and
candidate-state boundaries. Publication and nightly preparation use these
job-owned routes. The Top stories contract and historical ledger addresses
remain unchanged.

## Current source-text family

The source-text operations run on the `machine` listener and are served by the
`source-text` module of `services/host-probes`. Their path constants and strict
schemas live in `services/host-probes/src/source-text/declare-source-text-api.ts`
under the fixed HTTP date `2026-12-14`.

Table N - Source-text operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| N1 | POST | `/api/2026-12-14/clean-source-text` | Remove the machinery an injection needs from one text and return the rest. |
| N2 | POST | `/api/2026-12-14/fence-source-text` | Clean one text and return it between the two untrusted-source fence markers. |
| N3 | POST | `/api/2026-12-14/check-turn-marker` | Say why a rendered turn marker written into an article would survive the cleaner, or null. |
| N4 | GET | `/api/2026-12-14/get-source-text-declaration` | Read the cleaner's identity, fence markers, placeholders and request limits. |

Unknown and trailing-slash paths return HTTP 404 and wrong methods HTTP 405 with
`Allow`; a refusal body is `{ "code": ... }` and never carries the text sent.
The request bound and the caller's wait live in `config/host-probes.json` under
`source_text`. The [source-text reference](source-text-api.md) owns the
shapes, refusals, limits and the identity string.

## Current faithfulness-scorer family

The job-local TypeScript faithfulness scorer (`services/faithfulness-scorer`)
serves both the digest worker's `2026-12-16` single-window route and the
`2026-12-17` standalone document-evaluation, health and schema operations on
the `faithfulness-scorer` listener (`127.0.0.1:8797` in
`config/hono-server.json`). Route constants and strict Zod v4 contracts live in
`services/faithfulness-scorer/src/declare-faithfulness-api.ts` (digest window route)
and `packages/common-contracts/src/schemas/faithfulness-evaluation.schema.ts`
(document evaluation, health and schema).

Table O - Faithfulness-scorer operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| O1 | POST | `/api/2026-12-16/score-faithfulness-window` | Score one bounded source window and summary for native Digest Work. |
| O2 | POST | `/api/2026-12-17/evaluate-faithfulness` | Plan anchored whitespace word windows, reduce scores by maximum, reuse identical full sources, and return body-free outcomes and model identity. |
| O3 | GET | `/api/2026-12-17/get-faithfulness-health` | Read observed service readiness, PID, queue depth and verified ONNX model identity (`200` when ready, `503` otherwise). |
| O4 | GET | `/api/2026-12-17/get-faithfulness-schema` | Read the OpenAPI 3.1 document and JSON Schemas derived on demand via `z.toJSONSchema()`. |

All four operations require the configured loopback host, forbid browser
origins, enforce `x-idhazh-faithfulness-lease`, and return `Cache-Control: no-store`.
Operational windowing, queue and timeout bounds live in
`config/summary-evals/faithfulness-scorer.json`. The
[faithfulness architecture](../architecture/evaluation/digest-faithfulness.md)
owns ONNX weight verification and runtime execution.

## Current search-encoder family

The job-local search encoder serves 384-wide vectors on the committed on-device
search model. It runs as its own process on the `search-encoder` listener
(`127.0.0.1:8798` in `config/hono-server.json`), apart from the required text
encoder, so a failure of this optional encoder cannot stop the required one. Route constants, strict Zod v4
contracts and the connection binding live in
`services/text-encoder/src/declare-search-contracts.ts`; its bounds live in
`config/text-encoder/search-settings.json`.

Table P - Search-encoder operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| P1 | POST | `/api/2026-12-17/encode-search-texts` | Ordered texts and one token cap; one unit vector or typed skip per position, with the work done and the encoder identity. |
| P2 | GET | `/api/2026-12-17/get-search-encoder-health` | Native PID, readiness and the encoder identity: model, weights digest, graph level and runtime versions. |
| P3 | GET | `/api/2026-12-17/get-search-encoder-schema` | OpenAPI derived from the native Zod schemas; no interactive UI. |

All three require the private job lease (`x-idhazh-search-encoder-lease`),
forbid browser origins and foreign hosts, and return uncached responses. A
request's `max_tokens` runs from 3 (`[CLS]`, one token and `[SEP]`) to the
model's own position capacity, so both configured caps (`assist.max_tokens` and
`classification_encoding.max_tokens`) stay where they are. A longer text is
truncated at the cap, never refused; only an empty text and a text past
`max_text_chars` are skipped in-band (`EMPTY_TEXT`, `TEXT_TOO_LARGE`).

A caller receives its lease, the encoder identity and the request limits as
JSON in `IDHAZH_SEARCH_ENCODER_BINDING`. The binding carries no address: the
caller takes it only from the committed listener. The model identity is read
from `classification_encoding` in `config/idhazh.json`, and the reader refuses
a pooling or normalization other than `attention-mask-mean` and `l2`, a width
other than 384 (in that block or in the model's own `config.json`), and browser
and classification digest maps that differ. The
[search encoder page](../architecture/text-encoder.md#the-search-encoder) owns
the queue, the arithmetic rules and the events, and the
[listener reference](serve-pipeline-apis.md) owns lifetime and cleanup.

## Current Digest Publisher family

The job-local Publisher verifies its child over the private startup pipe and
loopback. Each native route requires its private lease and rejects browser
origins. The request cannot choose paths, a repository, a revision or write
permissions. A lost response does not close the child or replay the command.
The owner waits within the original deadline for that invocation's private
terminal result, or reports that it is unavailable.

The owner forwards validated diagnostics separately from the terminal result,
including its search encoder's events and the warnings its ledger and
search-index code print. Any other line is refused as `CHILD_DIAGNOSTIC_INVALID`.
Site budget warnings report the measured size, configured budget and remaining
headroom. Failed gates name the step and exit code without forwarding raw
subprocess output.

Table Q - Digest Publisher operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| Q1 | POST | `/api/2026-12-19/publish-digest-day` | Admit one current, retained or independent handoff command. |
| Q2 | GET | `/api/2026-12-19/get-digest-publisher-health` | Verify the owned PID and that it has not accepted a command. |
| Q3 | GET | `/api/2026-12-19/get-digest-publisher-schema` | Read OpenAPI derived from the native Zod contracts, without a UI. |

The handoff command is `{source:"handoff", plan, work, mode}`. It takes one
exact [artifact reference](ci-dispatch-inputs.md#three-shapes-and-a-closed-list)
per stage and an explicit `check-only` or `publish`. For a handoff, the source
fields in a successful result identify Work, not Plan or the Publisher.
The result distinguishes a landed or already-present day, no changes, and a
private check. A refusal distinguishes invalid input, a mismatched Plan
(`PLAN_MISMATCH`), a failed check, cancellation, failed delivery and an
unconfirmed push. Only an unconfirmed push names the candidate commit; it
does not claim to have published.
See [workflows](github-actions.md#assembly-recovery) for the supported caller.

## Current Gardener family

The job-local Gardener verifies its child over the private startup pipe and
loopback, as the Publisher does. Each route requires the private lease and
rejects browser origins and foreign hosts. The role a child is started with
decides which command route it serves: health and schema go to every role, and
a route outside the role's list is a 404. Route constants and strict Zod v4
contracts live in `services/gardener/src/declare-gardener-protocol.ts`; its
bounds live in `config/gardener-service.json`.

Table R - Gardener operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| R1 | POST | `/api/2026-12-21/plan-gardener-shards` | Plan the wake's shards from the committed declarations and one manual-dispatch selection; only the `plan` role is served it. When the startup carries a control run id, the route also [times and keeps evidence of its own run](gardener-api.md#measure-the-plan). |
| R2 | GET | `/api/2026-12-21/get-gardener-health` | The role, the native PID, and whether the child has taken its one command. |
| R3 | GET | `/api/2026-12-21/get-gardener-schema` | OpenAPI of the routes that role serves, derived from the native Zod contracts, without a UI. |
| R4 | POST | `/api/2026-12-21/run-gardener-shard` | [Run one planned shard](gardener-api.md#run-a-shard) of the wake's tasks and land what it did; only the `run-tasks` role is served it. When the startup says `measure`, the route also [times its tasks and lands their evidence](gardener-api.md#measure-a-shard). A long-running route: it holds its connection open for the minutes the shard takes. The `run-tasks` job calls it. |
| R5 | POST | `/api/2026-12-21/publish-gardener-fingerprints` | Check the control evidence the run's plan and history jobs uploaded, and land it, with the append job's own, as one commit on `main`; only the `publish-fingerprints` role is served it. A long-running route: it holds its connection open for the landing ([how](gardener-api.md#publish-the-control-evidence)). |
| R6 | GET | `/api/2026-12-21/get-corpus-squash-due` | [Say whether the corpus squash is due](gardener-api.md#check-whether-the-squash-is-due); only the `history-check` role is served it. No body and no parameter. The `history` job calls it. |
| R7 | POST | `/api/2026-12-21/rewrite-corpus-history` | [Rewrite the history](gardener-api.md#rewrite-the-history): squash the old history of `main` and force-push it under a lease; only the `history-rewrite` role is served it. The body is `{}`. A long-running route. The `history` job calls it on a due day. |

The [Gardener API](gardener-api.md) owns the roles, the lease, the refusal codes and
their statuses, and the owner programs that call the plan, shard, publish, history
check and history rewrite routes.

## Current llama serving family

The job-local serving listener verifies one owned native model before it admits
requests. A private lease binds the caller to that listener; no operation can
select a model file, recipient, or process. The Zod routes and their OpenAPI
description live in `services/llama-serving/src/declare-serving-api.ts`.

Table S - Llama serving operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| S1 | GET | `/api/2026-12-23/get-model-readiness` | Proved model, runtime, slot and template facts. |
| S2 | POST | `/api/2026-12-23/render-model-template` | Render the supplied turns without decoding. |
| S3 | POST | `/api/2026-12-23/tokenize-model-text` | Count or inspect tokens using the loaded tokenizer. |
| S4 | POST | `/api/2026-12-23/generate-model-completion` | One bounded, non-streaming generation request. |
| S5 | GET | `/api/2026-12-23/read-model-slots` | Read the admitted slot projection, or report it unavailable. |
| S6 | GET | `/api/2026-12-23/get-llama-serving-schema` | Describe the native contracts without a UI. |

Completion replies preserve the native probability values and token bytes
when reported. A sampled `prob` is not rewritten into a `logprob`, and a
missing probability window does not become a measured zero.
An explicit refusal, native error marker or unexpected call marker is not
stripped from an otherwise valid completion. Call arguments and native
error details do not cross the adapter.

While a completion (S4) runs, the listener reads the slot and logs a
[progress event](ci-model-runtime.md#one-owner-spans-startup-inference-and-shutdown)
with the tokens read and written.

## Current serve-litert family

`services/serve-litert` answers for one LiteRT model on the job's loopback. Its
paths and contracts are declared in
`services/serve-litert/src/declare-serving-contracts.ts`; the
[architecture page](../architecture/serve-litert.md) lists the operations.

## Current pages publication family

`services/pages-publication` decides whether a Pages run publishes and records
how the run ended. Its paths are declared in
`services/pages-publication/src/declare-api-paths.ts`, its payloads in
`declare-publication-contracts.ts`, and its committed bounds and data-only paths
in `config/pages-publication.json`.

Table T - Pages publication operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| T1 | POST | `/api/2026-12-23/decide-pages-publication` | Decide from the event, the default branch and, for automatic runs, bounded CI and deployment evidence. A refusal publishes nothing: `PAGES_INVALID_REQUEST`, `PAGES_BODY_TOO_LARGE`, `PAGES_GITHUB_UNAVAILABLE`, `PAGES_GITHUB_ANSWER_INVALID` or `PAGES_DECISION_FAILED`. |
| T2 | POST | `/api/2026-12-23/record-pages-publication` | Write the run's `pages-publications` row and, unless the listener was started without delivery, land that one new file on `main`. The answer names the delivery outcome; the workflow entry fails its step when the file did not land. Refusals: `PAGES_INVALID_REQUEST`, `PAGES_BODY_TOO_LARGE` or `PAGES_RECORD_FAILED`. |
| T3 | GET | `/api/2026-12-23/get-pages-publication-health` | Configured request bounds, without GitHub or Git reads. |
| T4 | GET | `/api/2026-12-23/get-pages-publication-schema` | The request, result and refusal JSON Schemas of both operations. |

Each decision writes one `pages_publication_decided` or
`pages_publication_failed` CloudEvent to stderr, plus
`pages_publication_evidence_unusable` when an evidence commit or the corpus
settings cannot be read. Each record writes one
`pages_publication_record_finished` or `pages_publication_failed` event. None
holds a token, a reply body or an exception text.

## Current live telemetry family

`services/live-telemetry` builds the intraday snapshot, pushes it to its orphan
branch and records each run
([live telemetry snapshots](../architecture/publishing/live-telemetry.md)). Its
paths are declared in `services/live-telemetry/src/declare-api-paths.ts`, its
payloads in `declare-live-contracts.ts`, and its committed bounds in
`config/live-telemetry.json`.

Table U - Live telemetry operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| U1 | POST | `/api/2026-12-23/name-live-delivery` | Name the cache key that would prove the live branch already covers this checkout, or none. |
| U2 | POST | `/api/2026-12-23/publish-live-snapshot` | Build, compare and push the snapshot. The final pass, given the landed run record, also names the delivery key. |
| U3 | POST | `/api/2026-12-23/record-live-run` | Write the run's `live-telemetry-runs` row and, unless the listener was started without delivery, land it on `main`. |
| U4 | GET | `/api/2026-12-23/get-live-telemetry-health` | Configured request bounds, without Git reads. |
| U5 | GET | `/api/2026-12-23/get-live-telemetry-schema` | The request, result and refusal JSON Schemas. |

A refusal is `LIVE_INVALID_REQUEST`, `LIVE_BODY_TOO_LARGE`,
`LIVE_BRANCH_REFUSED` (`HTTP 409`), `LIVE_NAME_FAILED`, `LIVE_PUBLISH_FAILED`
or `LIVE_RECORD_FAILED`. Commands write `live_delivery_named`,
`live_snapshot_published`, `live_snapshot_input_skipped`,
`live_run_record_finished` or `live_telemetry_failed` CloudEvents to stderr.
None holds a token, a reply body or an exception text; `live_telemetry_failed`
names only the error classes and typed codes behind the refusal.

## Current speech synthesis family

`services/synthesize-speech` turns text into audio with a registered voice model
on the job's loopback. Its paths and contracts are declared in
`services/synthesize-speech/src/declare-speech-contracts.ts`; the
[architecture page](../architecture/synthesize-speech.md) explains the models and
measurements.

Table V - Speech synthesis operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| V1 | GET | `/api/2026-12-27/get-speech-health` | The listener is up, and which model it holds. |
| V2 | GET | `/api/2026-12-27/get-speech-models` | The registered models and their voices. |
| V3 | POST | `/api/2026-12-27/synthesize-speech` | WAV audio and measurements for one text, model and voice. |
| V4 | POST | `/api/2026-12-27/assess-speech` | Transcript, word errors, naturalness and verdict for one WAV and its text. |

A refusal is `INVALID_REQUEST`, `BODY_TOO_LARGE`, `NOT_FOUND`, `UNKNOWN_MODEL`,
`UNKNOWN_VOICE`, `NOTHING_TO_SAY`, `INVALID_AUDIO`, `SYNTHESIS_FAILED` or
`ASSESSMENT_FAILED`.

## Current labelling family

`services/label-items` serves the [labelling tools](../how-to/label-the-faithfulness-queue.md#label-over-the-api)
on a developer machine. Its paths and contracts are declared in
`services/label-items/src/declare-label-api.ts`.

Table W - Labelling operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| W1 | GET | `/api/2026-12-27/get-label-health` | The listener is up. |
| W2 | POST | `/api/2026-12-27/get-label-queue` | What the faithfulness draw holds and how much of it can be judged. |
| W3 | POST | `/api/2026-12-27/get-label-item` | The next drawn item a labeller has not judged, with its article and summary. |
| W4 | POST | `/api/2026-12-27/record-label` | One verdict for the item last served to that labeller. |
| W5 | POST | `/api/2026-12-27/run-reference-command` | One [reference-set](../how-to/measure-a-classifier.md) verb, with its printed lines and exit code. |

A refusal is `INVALID_REQUEST`, `BODY_TOO_LARGE`, `UNKNOWN_LABELLER`,
`NOT_SERVED` (`HTTP 409`), `REFUSED`, `NOT_FOUND` or `OPERATION_FAILED`.

## Current persist-state family

`services/persist-state` loads and publishes state snapshots held as assets of a
prerelease, for the job that runs it. Its paths are declared in
`services/persist-state/src/declare-api-paths.ts`; the
[persist-state reference](persist-state-api.md) owns its payloads, rules and
refusals.

Table X - Persist-state operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| X1 | POST | `/api/2026-12-27/load-state-snapshot` | Download the newest usable snapshot into a job directory. |
| X2 | POST | `/api/2026-12-27/publish-state-snapshot` | Publish a directory as the next snapshot, unless the head moved. |
| X3 | GET | `/api/2026-12-27/get-persist-state-health` | Configured release tag and retention, without GitHub reads. |
| X4 | GET | `/api/2026-12-27/get-persist-state-schema` | The request, result, manifest, draft and refusal JSON Schemas. |

## Current store-vectors family

`services/store-vectors` searches, writes, retires and saves the story, event
and signature vectors of the job that runs it. Its paths are declared in
`services/store-vectors/src/declare-api-paths.ts`; the
[store-vectors reference](store-vectors-api.md) owns its payloads, tables, rules
and refusals.

Table Y - Store-vectors operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| Y1 | POST | `/api/2026-12-27/open-vector-store` | Load a snapshot directory's table files for one encoder recipe. |
| Y2 | POST | `/api/2026-12-27/upsert-vector-rows` | Write rows; a changed story names the revision it replaces. |
| Y3 | POST | `/api/2026-12-27/search-vector-rows` | Rank rows by meaning, words or both. |
| Y4 | POST | `/api/2026-12-27/read-vector-rows` | Read rows by id. |
| Y5 | POST | `/api/2026-12-27/delete-vector-rows` | Delete rows by id. |
| Y6 | POST | `/api/2026-12-27/retire-vector-rows` | File anchors in a month and drop the retired events from the hot tables. |
| Y7 | POST | `/api/2026-12-27/checkpoint-vector-store` | Write the changed table files into the directory. |
| Y8 | GET | `/api/2026-12-27/get-store-vectors-health` | Configured precision and weeks, and whether a store is open. |
| Y9 | GET | `/api/2026-12-27/get-store-vectors-schema` | The request, result and refusal JSON Schemas and the declared tables. |

## Current store-graph family

`services/store-graph` holds the topic tree of the job that runs it: typed
nodes, edges, aliases, changes and merge or split proposals in one SQLite file
whose database refuses a broken tree. Its paths are declared in
`services/store-graph/src/declare-api-paths.ts`; the
[store-graph reference](store-graph-api.md) owns its payloads, rules and
refusals.

Table Z - Store-graph operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| Z1 | POST | `/api/2026-12-27/open-graph-store` | Open a snapshot directory's graph, or start an empty one. |
| Z2 | POST | `/api/2026-12-27/upsert-graph-nodes` | Write nodes; each refused record is reported. |
| Z3 | POST | `/api/2026-12-27/upsert-graph-edges` | Write or retire edges; each refused record is reported. |
| Z4 | POST | `/api/2026-12-27/write-graph-aliases` | Point a merged id at its heir. |
| Z5 | POST | `/api/2026-12-27/resolve-graph-ids` | Answer the current id of each id. |
| Z6 | POST | `/api/2026-12-27/read-graph-nodes` | Read nodes by id, or one kind page by page. |
| Z7 | POST | `/api/2026-12-27/read-graph-neighbourhood` | Walk from one node to a depth and limit. |
| Z8 | POST | `/api/2026-12-27/record-graph-changes` | Record tree changes. |
| Z9 | POST | `/api/2026-12-27/read-graph-changes` | Read the changes of a time window. |
| Z10 | POST | `/api/2026-12-27/write-graph-proposals` | Count the runs that agree on a merge or split. |
| Z11 | POST | `/api/2026-12-27/retire-graph-records` | Retire dormant events and expire old stubs. |
| Z12 | POST | `/api/2026-12-27/checkpoint-graph-store` | Check the tree and write it into the directory. |
| Z13 | GET | `/api/2026-12-27/get-store-graph-health` | Whether a store is open. |
| Z14 | GET | `/api/2026-12-27/get-store-graph-schema` | The request, result, record and refusal JSON Schemas. |

## Upstream native-protocol exception

Only the serving adapter calls llama-server's native protocol. Completion,
template rendering, tokenization and slot inspection use its native routes
internally. The owner uses native health, identity and metrics checks for
startup and shutdown. Workload callers use Table S and never choose the
address of the native server.
See the [CI model runtime policy](ci-model-runtime.md) for runtime selection
and launch.

The exception does not apply to a first-party wrapper or to framework default
routes. Any other first-party deviation requires a routing decision before
implementation.

## See also

- [summary-evaluator-api.md](summary-evaluator-api.md) - evaluator listener and live application contract.
- [hhem-evaluation-api.md](hhem-evaluation-api.md) - HHEM scoring contract.
- [unieval-api.md](unieval-api.md) - native UniEval scoring contract.
- [summary-evaluation-workflow.md](summary-evaluation-workflow.md) - direct native generation and evaluator clients.
- [summary-generator-api.md](summary-generator-api.md) - prepared-text generation and its independent listener.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - shared process identity and owned-child lifetime.
- [gardener-api.md](gardener-api.md) - the Gardener's roles, lease, refusal codes and owner program.
- [feed-operator-api.md](../architecture/sources/feed-operator-api.md) - planner and delivery operations and native control flow.
- [text-analysis-api.md](text-analysis-api.md) - multilingual extraction routes and payloads.
- [gliner-api.md](gliner-api.md) - direct native schema-driven text analysis.
- [cluster-stories.md](../architecture/cluster-stories.md) - guarded membership, bounded draw and candidate UUID state.
- [source-text-api.md](source-text-api.md) - source-text cleaning, fencing and turn-marker operations.
- [persist-state-api.md](persist-state-api.md) - state snapshot loading and publication.
- [store-vectors-api.md](store-vectors-api.md) - vector search, rows and table files.
- [store-graph-api.md](store-graph-api.md) - the topic tree graph, its rules and its checkpoint.
