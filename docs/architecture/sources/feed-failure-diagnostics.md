# Feed and article failure diagnostics

**Last Updated**: 2026-12-28

Which operation failed, what evidence survives it, and which durations were
actually measured? This is the isolated TypeScript planner's diagnostic
contract.
[Harvesting](feed-harvesting.md) owns the request and extraction controls.

## One observation through every boundary

`HarvestDiagnostics` is owned by the TypeScript planner contract in
`packages/common-contracts/src/schemas/harvest-diagnostics.schema.ts`. Python
does not read planner diagnostics; there is no second model to keep in step.

One diagnostic object travels through the article observation, rejection
`details.diagnostics`, article assessment and typed decision event. Feed
outcomes carry the same object as their feed rejection. Live completion and
rejection events also carry `diagnostics`. Curation keeps the original
measurement rather than measuring harvesting again.
Screening and curation rejections retain the same original diagnostic object,
including successful fetch and extraction measurements before a later refusal.

Table A - diagnostic fields

| Id | Field | Meaning |
| --- | --- | --- |
| A1 | `http_status` | Last received target HTTP status, including a redirect or headers received before body failure. Null if no target responded. |
| A3 | `fetch_failure` | Exact terminal target-fetch cause: HTTP, timeout, unsafe target, DNS, network, body size or redirect cycle. |
| A5 | `error_code` | An actually available safe OS/TLS error token. Installed native error classes are classified by type, not message text. Unavailable DNS detail stays null. The wire format admits only uppercase letters, digits and underscores, up to 64 characters. |
| A6 | `extraction_failure` | Missing document root, DOM depth overflow, empty extracted content or missing title. Successful body extraction with no title remains distinguishable from empty text. |
| A7 | `failure_code` | The applicable native subset of item-health causes, including the selected measured extraction signal. A signal alone is not a refusal. A configured quality rejection stays separate from successful parsing and is unresolved for source attribution. Unmatched conditions use `unknown`, with their exact typed `detail`, rather than pretending to be a network failure. |
| A8 | `stopped_stage`, `detail` | The failed operation (`fetch`, `extract` or feed `parse`) and its fixed cause token. Feed parsing distinguishes malformed input from a successfully parsed empty feed. No fetched prose reaches this field. |
| A9 | `fetch_ms` | Measured milliseconds around that item's complete source fetch, including native connection work, pacing wait, retries, backoff, redirects and body reading. |
| A10 | `extract_ms` | Measured milliseconds around the synchronous article extractor, including typed failures. Null if extraction was not attempted. |
| A11 | `warnings` | A bounded set of warning kinds. Currently `malformed-json-ld` identifies invalid publisher metadata without declaring the article failed. |
| A12 | `quality` | Measured source/body words, independent publisher length, native shape signals, configured consequence and actual implementation fingerprints. Null before extraction or on historical rows. [Extraction quality](extraction-quality.md) owns each meaning and its unavailable readings. |
| A13 | `body_limit` | The configured decoded-byte limit and bytes observed at cutoff as a lower bound. It is present only when a feed or article response hit the limit; the remaining response is not read to obtain a full size. |
| A14 | `response_evidence` | Target facts: content type, measured decoded bytes, declared content length if available, selected headers, truncation names and native browser profile. An absent response stays null. |
| A15 | `pacing_time_ms`, `pacing_settings` | The terminal record's summed measured queue wait and the effective domain delay, publisher delay, jitter and enable setting. Each actual attempt keeps its own `pacing_wait_ms`. |

The [public fetch response](feed-operator-api.md) forwards the same `body_limit`
under the existing `body-too-large` failure. It does not measure the body again
or read beyond the cutoff to claim a complete response size.

Null means unavailable or unperformed; zero milliseconds means a real
measurement rounded below one millisecond. Inactive feeds, invalid entry
identity and pre-download age refusals have null diagnostics, not zero fetch
and extraction times. Feed parsing retains its separately measured
`parse_duration_ms` on the feed outcome.

Pacing wait includes time in the keyed queues and waiting for shared network
capacity. An attempt's `duration_ms` excludes that wait and retry backoff;
the enclosing fetch elapsed time includes them. Validation-only refusals
record zero wait. Null pacing measurements mean they were not recorded.

Failed feed progress events may include `requested_feed_url` and
`final_attempted_feed_url`. Each address uses the same diagnostic policy as an
article address: credentials and signed query addresses are refused, and other
query values and fragments are removed. The requested address is not presented
as the final address after a redirect. The final field names the last feed
target sent in an HTTP request, or is null when no such request was sent.
Neither address comes from feed contents.
Each failed dispatched request also emits a `request-attempt` event. Its
separately validated `network_failure` details keep the actual status, profile,
response evidence and ordered attempt facts. Failed requests remain visible
when a later retry or secondary profile succeeds. Terminal fetch/parse events
carry captured evidence; a parse failure has no invented failed HTTP address.
`requested_url` is the operation input, `final_attempted_url` is the last
dispatched target, and `failed_url` is the actual failed target request.
Local validation has no failed
request address. Redirect history preserves sanitized hop addresses and status.

The workflow relay publishes the producer's safe failure facts as
`planner.workflow-failure`. A failed dispatch retains the normalized host of
the actual request, the feed and known publisher, opaque document identity,
HTTP status, native cause, available transport error code, and zero-based
attempt sequence and retry index. The sequence includes preceding validation
attempts. A later successful retry does not remove the failed dispatch.
Terminal document work, policy refusals, history gaps and planner
stage failures retain their own causes and applicable identities. Unavailable
evidence stays null. The workflow form omits URL paths and queries, response
headers and bodies, history file paths and exception text. `source_cooldown`
records only the basis (seconds, UTC date, missing or invalid header) and
remaining milliseconds. On a failed dispatch it records the reservation
applied for the observed 429. On a terminal fetch it records the reservation
in effect when a queued target stopped without dispatch; that target adds no
HTTP request or failed-dispatch event. A prior 429 remains visible if its
retry could not start. No new fields enter standalone API responses or Parquet.

`harvest.response_diagnostics` initially selects `content-type`,
`content-length` and `retry-after`, bounded to 256 characters per value.
Configuration rejects credential-related header names and redirect headers.
Values are printable ASCII; shortened values name their header in
`headers_truncated`. The typed evidence format admits at most 32 headers and
512 characters per value, independent of the flexible log-detail budget.
Decoded size is measured before UTF-8 conversion. Native decompression may
remove content length; no replacement length is invented.
There is no response-source discriminator: all byte-limit evidence describes
the feed or article target. A target address appears only when its request
was actually dispatched.

Existing rejection `details.http_status` and article observation status cells
are projections of the same fetch result, not independent requests.
`EXTRACT_FAILED` identifies typed extractor errors; `EXTRACT_EMPTY` identifies
empty text. Missing title alone retains `MISSING_REQUIRED_FIELDS`. An absent
feed title cannot override a real fetch failure's diagnostic cause.
The `network_error` production category covers DNS and deadline failures;
`fetch_failure` and `error_code` retain the narrower cause. Exact HTTP codes
remain intact: HTTP 404 means not found, 429 means rate limited, and 503 means
service unavailable.

A configured quality rejection follows a successful parse. Its parse work fact
remains successful and the completed parse event stays separate from a failed
`quality` event. That diagnostic-only event carries the typed
`quality_rejection` reason and measured source/body word counts; it creates no
second work fact or accounting charge. Its article address uses the safe
diagnostic projection: credentials and query or fragment values are removed,
and signed addresses are omitted. The same measured reason reaches attribution
as a quality decision and remains unresolved; it does not create a source
refusal.

## Clocks and warnings

Live `durationMs` is nullable. Feed and article completion records measure
their own enclosing operation. An event without an operation measurement
carries null; it never borrows the time since another worker's event.
`elapsedMs` is time since the run's progress logger started.

Audit `step_elapsed_ms` remains elapsed wall time since the stage began, not
an individual article's duration. The JSONL envelope exposes it as
`stepElapsedMs`. Its `durationMs` is the stage's elapsed time only for a stage
completion; feed and harvest-decision durations use the recorded operation
measurements. Later decisions do not claim to have timed harvesting again.

The existing JSON-LD parser removes malformed script nodes from its parsed
document before Defuddle runs, and records a malformed-metadata warning without
copying publisher input. Valid JSON-LD remains available to the project parser
and Defuddle. Each parsed article with warnings logs one `quality` `completed`
progress event naming them, with feed and candidate identity, and keeps them in
its diagnostic object even if extraction succeeds.
Defuddle 0.19.5 has no supported logger callback. This change neither replaces
its parser nor patches or suppresses the global console; removing malformed
scripts prevents its parser from retrying and logging them. Its debug option
stays off.

Native decompression and cancellation belong to the
[source transport](feed-harvesting.md#request-and-extraction-controls).
Failure evidence includes response headers received before a body read fails;
cleanup cannot replace that status with an unclassified cancellation error.

## Historical records

Current rejection rows, events, fetched documents and optional failed-input
metadata use their declared `2026-11-02` contracts. Robots fields and request
phases are absent, not null placeholders. Python-owned item-health vocabulary
and saved files are unchanged. Nothing reconstructs a missing HTTP status,
error token or duration from a broad earlier rejection reason.
Rejected rows retain measured pacing time and effective settings; response
header maps remain outside that Parquet row. Live stages do not reopen earlier
transport captures.

The native Parquet reader requires the current envelope version, row version
and physical column set. It refuses older files rather than filling missing
columns or rewriting their bytes. A current row with actual new diagnostics
cannot be encoded as an older proof that would discard them.
Private documents and events also require their current stamp and shape.
Health history uses its separate
[required-field rule](../../reference/feed-planner-ledgers.md#field-based-health-history):
retired enum values are field gaps, not translated outcomes or a whole-file
refusal. Valid independent counters and calculations remain usable.

## Historical evidence limits

An HTTP success records a download result, not valid feed content. A health
row can have `outcome = ok` and `FEED_PARSE_FAILED`. The safe `malformed-feed`
token identifies parsing failure, but cannot recover its exact cause without
the original response body, content type and parser evidence.

An empty extraction is not a media exclusion before download. Check the
captured run's media configuration and offered metadata. A URL matching a
current rule need not have been excluded by an earlier run. Missing bodies,
response types and measured word counts stay unknown; today's minimum word count
cannot reconstruct a historical reading.

Requested addresses and dispatched targets are distinct evidence. A logged
requested article address names the input to the fetcher, not the last redirect
hop. Historical feed failure events may retain no addresses. A catalog address
cannot replace an unrecorded final target. Status can come from a separate
health or rejection record, but an absent target status remains unavailable.

Missing historical records do not demonstrate a code defect. An observed
target refusal does not establish its underlying cause. Absent bodies, parser
causes and final targets are evidence gaps, not grounds to infer a cause or
change request, media or response-limit policy.

## Remaining production differences

No granular DNS, connect, TLS, first-byte, body or retry timing is
reported separately. The current transport supplies no such measurements;
the complete fetch duration must not be divided into invented socket phases.
Failed retry/profile attempts are retained in current events and optional
body-free diagnostics. They do not create a committed per-request history.
The current health row instead retains bounded grouped article request
outcomes by actual UTC dispatch day, alongside the source snapshot's nullable
publisher identity. Every dispatched retry and redirect is work, but only a
terminal refusal contributes an article failure. A recovered request failure
remains in its status/fetch-cause group without making that article fail.
The group preserves a fetch failure after HTTP 200 headers, including a decoded
body limit. Unknown or incomplete measurements stay null, and historical
request totals remain independently readable without an invented summary.
[Health ledger fields](../../reference/feed-planner-ledgers.md#c-feed-health-state)
own the stored shape and its current-only writer rule.

The [quality contract](extraction-quality.md) records the remaining extractor
differences, missing sibling-host measurement and worker-owned token/cap
measurements. Recording a shape signal and rejecting an article for it remain
different behaviors. This change does not alter ranking, workers or production
cutover.

## Operation failure attribution

Each failed fetch, parse or request-attempt observation keeps its existing
`failure_code` and records whether the evidence belongs to the source, the
pipeline or remains unresolved. This describes the observed operation; it
does not diagnose intent, prove a paywall or blame a publisher-wide problem.

**Table B - operation failure attribution**

| Id | Evidence | Attribution |
| --- | --- | --- |
| B1 | A target request reports typed `http` failure with HTTP 401, 403, 404 or 410 | `source` |
| B2 | Article extraction reports typed `empty-content`; a feed parser reports its typed `malformed-feed` failure | `source` |
| B3 | Local target validation rejects an unsafe address, the configured body limit stops a response, or the extractor reports its depth limit | `pipeline` |
| B4 | Other HTTP failures (including 408 and 429), DNS, network, timeout, redirect-loop, missing document root/title or any untyped exception | `unresolved` |

HTTP 403 is an observed refusal for that article request only. It is not proof
that the article is paywalled or that the publisher has failed generally.
The selected HTTP codes mean access was refused or the target was absent;
they do not identify why. Other client-error codes do not establish source
responsibility. A missing root or title can be an extractor fault, so it does
not establish source responsibility either. The existing `empty-content`
outcome establishes failed technical extraction only, not poor editorial
quality. No new word-count, suitability or semantic test supplies attribution.
Retries keep separate attempt rows and their own request counts. Their shared
fetch event identifies one article operation; counting article opportunities
must not count each retry as another article.

A successful article parse has no failure attribution. The later
`ArticleAssessment.extraction_outcome` reports `success` only when extraction
produced measured words, `failed` for a failed or empty extraction,
`not_attempted` when extraction did not run, and `unavailable` otherwise. A
model failure after usable extraction does not change that extraction result
or make the source responsible.

## Design rationale

Better failure detail matters more than keeping an inferior consumer interface
and its technical debt.
One typed diagnostic object replaces loss-prone partial mappings. Separate
extraction rejection reasons remove the false claim that a successful HTTP
fetch failed. Native validation adapts existing cases and recordings only;
no test cases, Python runtime dependency or test tooling are added.
One native failure schema narrows the shared item-health vocabulary, so input
projection, diagnostics and probe output cannot drift into different choices.

The page is separate because harvesting owns request behavior while this page
owns the evidence that crosses its boundaries.

Grouped request outcomes keep retries visible as work without charging one
article failure for every attempt. Capturing the publisher alongside that
measurement prevents later catalog edits from changing attribution. Unknown
history is left unknown rather than inferred from terminal article outcomes.

## See also

- [Harvesting](feed-harvesting.md) - target requests and extraction controls.
- [Health ledger fields](../../reference/feed-planner-ledgers.md#c-feed-health-state) - saved status and check results.
- [Planner checks](../../how-to/run-feed-ingest-plan-test.md) - offline validation and saved output.
