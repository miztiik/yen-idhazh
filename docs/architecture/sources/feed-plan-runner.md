# Running the isolated feed planner

**Last Updated**: 2026-12-17

How do the API and CLI execute one real feed plan?
Both compose the same units. The digest workers read the selected-articles file
the run writes, and published global health data is unchanged.

## Entry points and controls

From `services/feed-ingest-plan`, use `bun src/index.ts --serve` for the
loopback listener or `bun src/index.ts --cli` for an awaited one-shot run.
`config/feed-ingest-plan-service.json` supplies validated settings. Its service
flag defaults off until production use is approved.
Its `inputs.published_url_lookback_days` value overrides only the planner's
published-URL exclusion window; the global value remains unchanged for other
consumers. The local seven-day window is not the article-age limit.
Beside it, `inputs.selected_articles_publish_timeout_hours` controls the
[temporary hold on another run's selections](planner-feed-history.md#curated-retirement-and-external-outcomes),
independently of publication and article age.
`listener.max_body_bytes` limits incoming API request bodies.
`extract.max_body_bytes` limits fetched article response bytes.
`listener.parser_concurrency` controls the shared feed XML and article HTML
parser workers, not the number of feeds fetched.

`GET /api/2026-11-07/get-feed-planner-health` reports listener availability and enablement.
The workflow child also reports its startup nonce, process ID and run identity.
The service owns its API code and workflow adapters. GitHub workflow YAML
calls `services/feed-ingest-plan/scripts/`; no native API depends on
`.github/scripts/`. Only the independent `ai-pipeline.ts` generation experiment
remains there; its reader and tests live under `tools/ai-pipeline-experiment/`.
Neither supplies native feed API execution, history, verification or reporting.
The workflow entry is `scripts/run-feed-ingest-plan.ts`. Preparation lives in
`scripts/feed-ingest-plan-workflow-inputs.ts`: it loads authored settings from
the initial checkout, enables only this invocation and captures identity, effective policy and host
controls. The local machine listener captures opening host evidence, then
stays available while the planner runs and records its
[task performance](../../reference/task-performance-api.md#time-a-task).
Code identity comes from the checkout's validated `GITHUB_SHA`, or
an explicitly supplied runtime identity for a standalone caller. Missing or
invalid identity fails before writes. Preparation, startup, output verification,
reports and artifact packaging never query `HEAD` or invoke Git.
The initial checkout supplies code, registered raw and compact ledger inputs,
and the existing publication inventory at the same ref. No later history fetch
or sparse expansion changes that input. Git is used again only for actual
final data delivery.
`scripts/feed-ingest-plan-http-client.ts` calls an existing listener
and verifies retained output; it does not start or stop the listener. The entry
supervises its native `scripts/serve-feed-apis.ts` as a separate child process in
one workflow step. Its group-selected address comes only from `config/hono-server.json`;
standalone listener settings above do not select it.
It verifies private-pipe readiness against the child's
process ID, a fresh startup nonce, run, attempt, captured UTC clock and code
revision, then checks that both shared process health and the native planner health
response match. Delivery uses its separate `get-data-delivery-health` operation.
An occupied port,
wrong identity, early child exit or expired readiness fails the step explicitly.
The same child handles one complete planning request. That request captures
the actual health report, then releases its finalized collection before
replying. The HTTP client saves and verifies the returned result; it makes
no report or release continuation. A failed report or release fails the
request without erasing independently completed planning output.
Always-run finalization then starts its separate delivery application with the
[safe-persist routes](feed-operator-api.md#safe-persist-http-delivery).
It reuses the existing metadata adapter and the same process-lifetime code,
without loading collection inputs or reopening in-memory planner batches.
This keeps completed partial metadata available after the planner exits.
The [shared server contract](../../reference/serve-pipeline-apis.md) owns
route groups, lifecycle evidence and failure-log filenames.

By default the entry plans over the file that `inputs.sources` names, currently
`config/sources.json`. A workflow step may set `SOURCES_FILE` to one
checkout-relative POSIX path, such as a feed list an earlier step just wrote,
and that invocation plans over exactly that file. The path comes from the
workflow, never from fetched text. The file passes the same rules as the
authored catalog: `feeds` is required, `retired` and `publishers` are optional,
and publisher references and ids are checked. The feed entry is declared once in
[`source.schema.ts`](../../../packages/common-contracts/src/schemas/source.schema.ts),
so a writer and this reader share it. A blank value, an absolute path or a path
that climbs out of the checkout fails on the `SOURCES_FILE` key; a missing or
invalid file fails naming `SOURCES_FILE` and the file. Each fails before any
request. The path travels to the child in the private startup settings, so both
processes read the same file. Output stays under `RUNNER_TEMP`; naming a file
changes no committing step.

A digest run needs three controls the plan does not produce, and
`scripts/read-digest-run-controls.ts` reads them after the planner finishes,
from the planner's date and the dispatch inputs. A dispatched date must be a UTC
day equal to the planner's, so a run cannot be pointed at another day; the
scorer flag resolves to true when blank; and `run.shard_timeout_minutes` comes
from the extraction file that `inputs.extraction` names. It writes the
`shard_timeout_minutes` and `faithfulness` step outputs, reads no article text
and writes no file.

The private startup pipe carries validated effective settings and planning
policy, a relative temporary output root and scalar execution identity.
The child reloads named authored inputs, applies that invocation's effective
policy, then reconstructs its fixed run-start clock and live selection
clock. No function, map, credential or article body crosses this pipe. Startup
data is not a saved artifact and is never accepted by an HTTP route. Plain
`--serve` does not acquire history or supply workflow controls. Each standalone
execution follows the same file-capture rules as a collection.
Workflow age overrides travel in that private policy, not as extra `/plan-feed-ingestion`
request fields. Each child receives its own policy without editing authored
configuration.
Selection and health recording use the bounded planning capture. The separate
request report may read additional closed days; an error in those report-only
days cannot discard completed feed or article work. Collection startup failures
still write a failed run, and cleanup errors do not replace the original cause.

The shared `config/hono-server.json` controls these process waits, not the
feed service settings. `supervision.readiness_timeout_ms` bounds startup and its health check.
`shutdown_timeout_ms` allows graceful drain after success, failure, cancellation
or pipe closure. `forced_exit_timeout_ms` bounds the supervisor's wait after
killing only its owned child. Defaults allow 30 seconds for readiness, 10 seconds
for drain and 5 seconds to confirm forced exit. The child also applies its own
drain bound if its supervisor disappears. No process is detached, no process
name is used for cleanup, and runner process tracking remains enabled.
`POST /api/2026-11-07/plan-feed-ingestion` accepts optional numeric `article_limit` and `shards`,
a configured `partition_strategy`, and the booleans `include_selected_urls` and `persist_article_text`.
Unknown fields, strings in numeric or boolean API fields, invalid counts and
null controls fail before work. Blank limit, worker count and partition CLI values mean
omission. There is no date control.

`response.include_selected_urls` in `config/feed-ingest-plan.json` defaults to
false. An explicit request boolean overrides it, including false when config
is true; omission uses config. CLI `--include-selected-urls` alone means true.
Explicit `true` or `false` accepts either a space or `=`, such as
`--include-selected-urls false` or `--include-selected-urls=false`. Empty,
invalid and repeated display controls fail.

Every combined run summary returns the effective `include_selected_urls`,
ordered `selected_article_ids` and `assignments[].article_id`. When enabled,
every existing assignment also requires `canonical_url` whose full digest
matches its article identity. When disabled, the URL property is absent, not
null. An empty selection keeps an empty assignments array. This also applies
with partitioning disabled and null worker assignments. Pre-run errors retain
their separate shape without an invented display setting.

The runner resolves this choice once in `FeedPlanResult.include_selected_urls`,
outside the persisted run row. HTTP, CLI and saved `response.json` use the same
summary schema. URLs come from selected metadata already in memory; its
selected-text artifact already contains them. No source fetch, Parquet lookup,
parallel URL list or routine URL logging is added.

An article limit bounds the chosen result, not the offered input. Age eligibility
uses the run's effective global ceiling, resolved before article fetching and
reused by screening, selection and reporting. Known age equal to the ceiling
passes; unknown timing stays eligible with null age and zero recency. The
effective-policy report names the value and configuration/override origin.
Retired age-array and allocation controls fail validation, not conversion.
Strategy `none` requires one
worker; other counts obey `partition.min_shards` and `partition.max_shards`. A
request that names no count gets one worker per `partition.shard_size` selected
articles within those bounds ([partitioning](feed-partitioning.md#allocation-and-persistence)).
`partition.enabled=false` bypasses worker
assignment without bypassing article selection.

## Planning pages a test names

How does a test give the planner pages and get the digest's input file?
`scripts/plan-given-pages.ts` (package script `plan-given-pages`) reads each
named page with the planner's own units and writes the selected-articles file
for them, without ranking. It is a script and not a route: it reads no planner
history, selects and partitions nothing, and writes no ledger row.

`--request` names one JSON file and `--output` the file to write, both
checkout-relative POSIX paths. The request is declared once in
[`declare-given-pages-request.ts`](../../../services/feed-ingest-plan/src/declare-given-pages-request.ts):
`execution`, `commit`, `shard_count` and `pages` of `feed_id`, `url` and `title`.
The attempt comes from `GITHUB_RUN_ATTEMPT` and is 1 when blank. Stdout carries
only `date=` and `item_ids=`, so a workflow can append it to its step outputs;
a refusal goes to stderr, exits 1 and writes no file.

- **Feed.** A page's feed must be an active feed in the file `inputs.sources`
  names. It supplies the tier, weight and publisher; an inactive or unknown feed
  is refused before any request.
- **Read.** Pages are read in the order named, one at a time, through
  `createSourceFetcher` (target, redirect, retry and body-limit checks),
  `parseDocument("article")` (extraction and the sanitiser) and
  `prepareArticleInput` (the input word limit), under the same configuration
  the planning run applies to an offered article. The headline is the test's;
  the page's own is never used.
- **Refusal.** A page that cannot be read - a failed fetch or parse, a paywall,
  no usable text or an extraction the quality rules reject - fails the run after
  every page was tried. The message names each page by its address without query
  or credentials, its feed and one cause from a closed vocabulary, and never
  anything the host wrote.
- **File.** The shared assembler writes the digest's
  [selected-articles file](#first-sight-and-retained-output) with its usual schema.
  Position is the editorial rank and the worker is the position modulo
  `shard_count`. Every rating is zero, no page has an age, and publication and
  the freshness cutoff are the selection's own instant. Word counts come from
  the planner's counter after the input cut, and `config_sha256` is the
  planner's own configuration hash.

Screening's own gates (press-release, link-heavy and concealed-text filters, the
screening word minimum, blocked categories and URL markers) do not run, because
the test names its articles. Extraction's own quality verdict does.

## Real composition and identity

The router dispatches to execution modules. `/plan-feed-ingestion` calls the stage APIs over
the trusted local listener using validated JSON requests and outcomes. HTTP
is transport, not process isolation or an external message broker. If the
collection-start response is ambiguous, the planner checks existence over HTTP.
That reply does not grant ownership. Recovery also requires the private startup
reservation that created the collection. A rejected invocation cannot cancel,
finalize, release or write an outcome over another live run. Only the matching
child operation consumes a pending reservation, and only its invocation can
discard it.
The reservation retains the actual admitted startup promise while preparation
is in flight. If the caller cancels, that invocation awaits its preparation
before deciding whether to cancel, account for and release the created work.
It never waits on another invocation's preparation.
A received request carries its own cancellation signal into admission. A
cancelled queued start is refused, rather than becoming an independent direct
start after its reservation was withdrawn. Non-cancelled direct stage calls
keep their existing lifecycle.
An unreadable existence reply still permits cancellation, final accounting and
release when that private reservation proves ownership. The failed result keeps
the original startup failure, lookup failure and bounded cleanup evidence.
Orchestration takes selected metadata and the exact saved selection-start and
evaluation UTC timestamps from the validated selection response. It takes
assigned metadata, strategy and dispatch count from the partition response,
without reading either text-bearing batch back from the local stage store.
The [identity projection](../contracts/identity.md#typescript-resource-addresses)
validates public article keys and restores the native storage field only for
orchestration's existing metadata calculations.
The returned result contains metadata only; persistence still consumes the
server-owned batch and writes the unchanged selected text artifact.
One collection owns one parsed batch for every configured feed, its offers,
terminal outcomes, identity, effective policy and cancellation.
Offers and article results are indexed by candidate identity within that
collection. Each fetch or parse reads and changes only its own offer.
The complete validated parsed payload is assembled at collection completion,
cancellation or an explicit stage read, not after each article. Current health
counters are captured at those boundaries, not copied into every offer update.
Feed parsing applies the existing pre-download gates before scheduling article
HTTP calls. Rejected offers keep their original identities, first sight and
rejection accounting without a fetch receipt or another failed HTTP call.
Selection waits for all required feed and article work. It cannot select a
single feed's partial input. When partitioning is enabled, its HTTP request
follows selection. When disabled, there is no partition request: selected
metadata keeps null worker assignments. Health recording and selected output
are independent writes; useful selected output survives a health-save refusal.

Only a privately reserved combined run defers the harvest and selection
rejection writes. Those stage replies say `deferred`, not `empty`. After
collection, selection persistence, health and diagnostics settle successfully,
finalization seals the same attempt's server-captured decisions. Its receipt
becomes `files.rejected_articles` in the combined response. On failure or
cancellation there is no final rejection receipt; completed independent
receipts and typed diagnostics retain their own lifecycle. Explicit stage
callers still write their own rejections.

Once selection finishes, the run retains its selected count and
`selection_metrics`, even if assignment or persistence then fails. A completed
empty selection has zero website/feed counts and a null mean substance score.
Null metrics mean selection did not complete, not that it completed with zero
articles. Standalone selection and partition chains retain that same completion
evidence in memory and save it with their run outcome. Document-only completion
has null metrics. A saved standalone persistence failure is terminal for that
batch: repeating it returns the same failure, not a successful write paired
with stale failed run facts. A new selection or partition creates a new
execution. The [audit page](feed-ingest-audit.md) owns the metric
meanings and report wording; these summaries never change winners or scores.

One execution has isolated run identity, attempt, clocks, counters, timings
and batches. Run start supplies the accounting date. The saved parsed age
clock is D19; the fresh selection/feedback clock is D22. Actual HTTP and feed
work use their own UTC occurrence dates, including work after midnight.
Request counts belong to the instant each target dispatches, not the later
response settlement or parsing instant. Only feed and article requests count;
request-report completeness has no third request category.
The workflow supplies the retry attempt as execution metadata; local runs use
the first attempt. The caller supplies the producer identity at runtime when
it has one; the standalone runner uses its named default. Neither value is a
service setting.
Elapsed duration comes from the monotonic process clock, not wall-clock
subtraction. If the original execution clock is unavailable, total duration
is null. A restart does not resume a standalone chain.

The [shared history load](planner-feed-history.md) captures saved health,
discovery, publication-URL exclusions, settled failures and other runs'
time-limited selections before fetching. It retains that
input in the live execution state, then applies actual current work before
selection and finish. Its complete measured cost belongs in `plan-runs`, without
per-candidate history reads or a separate persisted summary cache. The same
captured records supply every HTTP stage, including request reporting.
New timing entries name these purposes `feed-health-before-fetch` and
`feed-health-for-selection`. Their names, not their positions, identify them.
Selected publication fallback uses the same saved selection-start instant,
after admission; the older saved age clock and first sight are unchanged.
Current endpoint eligibility uses supported
[health-ledger calculations](feed-availability.md). Unknown availability alone
does not block an active feed. There are no shared reservations or availability
commits before final delivery.

## Concurrency and ownership

There is no all-runs readiness chain. Independent plans and document
requests can progress together. Configured pools bound permitted requests
and history reads. One listener shares `listener.parser_concurrency`
native XML and HTML workers; concurrent requests do not each create another full
pool. CLI work can own a pool for its own lifetime.
Live work pins its loaded evidence and retained references. Capacity expiry
removes both together; an expired stage cannot reload old input. No listener-wide
run queue is added.
One process-local source pacing scheduler is shared by the listener's collection
and standalone document fetches. Its domain and non-null publisher queues cover
each dispatched source request without reserving sources across runs.
Final accounting does not unpin the collection. The planning request captures
its health summary while the same child still owns the selected result, or the
completed global parsed result if selection failed. It releases that collection
in its final cleanup path, even after report, run-recording or cancellation
failure. Direct stage callers retain explicit release. The configured
capacity bound still applies; no saved response can reopen released input.
Closing a request-local listener does not release another collection's pinned
input. That collection's explicit release ends its live ownership.
The feed pool bounds feed fetch-and-parse pairs by `harvest.concurrency` and
releases them before article work so later feeds can start. The article
pool allows that many fetches plus `listener.parser_concurrency` parses to be
in flight. With pacing enabled, the combined run admits at most one pending
fetch per requested domain and publisher before claiming either pool or a
live-document slot. The next fetch can start while the previous document
parses. An embargoed source cannot fill the pool with its sibling offers;
unrelated work can use any remaining capacity. Redirect hops use their actual
destination keys at network admission. The listener enforces the shared
network and parser limits separately.
Within one plan, feed and article parse HTTP calls share one
`listener.parser_concurrency` limit before those calls start. Other offers wait
in orchestration, rather than starting a worker deadline before a parser can
serve them. The worker deadline
still includes its own queue, and the elapsed collection timing includes the
orchestration wait. Rejected offers do not
enter either pool. The final article limit does not stop required collection
work or reduce its input.
Fetch/parse pairs also share the configured live-document capacity. Waiting
for a slot does not remove an offered article. A parser claims its fetched
input exclusively and releases the original body when processing ends; active
run and stage references remain pinned until the work ends.
Preflight rejections remain in discovery and health totals, but do not emit
article-work progress events for requests that never started.

Workers use the actual extractor and sanitizer. Fetch precedes its parse.
One request's cancellation or failed worker must not close another request's
jobs. Listener shutdown closes its owned workers; an injected pool remains
with its caller.

The workflow forwards termination to its cancellation signal and closes the
startup pipe in `finally`. The child observes EOF as well as termination signals,
stops accepting requests, cancels parsing and drains its listener. If drain does
not finish within the configured bound, the child exits and the supervisor
reaps it, using a forced kill only if needed. Completed response and health files
remain in the temporary run directory for the unchanged finalization, report,
artifact and recovery tasks. A planning or later request failure remains a
failed workflow. The saved response retains completed planning facts and the
actual report even if a separate report-file write or child shutdown fails.

## First sight and retained output

Discovery records global earliest sight by canonical URL key, independent of
the feed that encountered it. Exact named UTC-day directories and compact
files bound its configured lookback. A failed read or missing referenced file
does not prove absence; a successful empty local membership check does.
Each execution keeps its new sightings separate from the saved baseline.

The [selector](feed-curation.md) scans all admitted numerical records for each
winner. It chooses the smaller of the article limit and distinct eligible URL
supply, including through negative scores. Unused slots therefore mean
exhausted unique supply. Partition assigns workers without reranking or
backfilling; disabling it does not bypass selection.

The same chosen identities produce metadata-only raw/compact Parquet and one
original-text artifact. Each carries required `word_count` and
`substance_word_count`, including measured zero, without recounting or changing
the body/work estimate. Known timing remains signed and explicit; unknown
timing remains null/`unavailable` with zero recency. Both variants carry the
UTC global-policy cutoff, separate from publication fallback provenance.
Every parsed identity has one screening, selected, duplicate or capacity
outcome. Health is batched by execution and actual UTC work day. A small
run row records completed, partial or failed outcome, including an explicit
empty result. The [ledger reference](../../reference/feed-planner-ledgers.md)
owns the exact fields and row identities.

With `persist_article_text: true`, the combined API also writes
`inputs.artifact_root/<run_id>/<attempt>/parsed-articles.jsonl` beside
`selected-articles.json`. Omission or `false` creates no parsed text file.
Each [versioned record](../../../packages/common-contracts/src/schemas/parsed-article.schema.ts)
keeps the first successful extraction for a canonical URL in that execution,
including articles not selected. It records the URL and its stable key, title,
available feed, publisher, author and category details, the feed-derived UTC
time if known, the actual UTC fetch time, and the run, attempt and code revision.
The text and its word count come from the existing sanitizer and extractor
before the model-input word cap. The export does not refetch, backfill source
times with selection times, or record failed extractions, fetched HTML,
request or response headers, prompts, or credentials. An address with
credential-like query fields fails the export instead of changing its identity.

The writer awaits appends as parses finish. After successful planning and
cleanup, it closes and renames the temporary file; no successful extractions
produce a valid zero-byte file. Failed or cancelled planning does not publish
the export. Export write failures are reported without changing completed
selection or ledger output. A forced stop can leave an unfinished `.part`
file; it is not an output.

The workflow runner accepts only `PERSIST_ARTICLE_TEXT=true` or `false` when
set. A nonempty `parsed_articles_artifact` output means both it and the
existing `selected_articles_artifact` are exact, verified file paths relative
to the checkout for the completed run and attempt. The runner does not copy,
upload, or commit either text file. The API response, ledgers and logs do not
carry the export or its text.

Progress and failure events are sparse and body-free. Each JSONL
line has a CloudEvents envelope with a fresh occurrence ID, native operation
context and a flexible `data.details` object; callers may
name required detail keys for an event. The publisher marks missing requested
keys or unsafe details with `data.details._compliance.status` set to
`NON_COMPLIANT`, and does not include rejected values in that marker. Unknown
detail keys are allowed. Caller-supplied HTTP URLs and detail keys for article
text, bodies, policies, headers, credentials or URLs are refused. Details are limited to
4,096 bytes, six levels, 128 values, 128 characters per key and 512 characters
per string. Failed source requests also use a separately schema-validated,
fixed-size `network_failure` projection for required status, profile,
safe addresses and bounded response headers. The flexible-field filter and
its budget remain intact; they do not remove this typed evidence.
The [diagnostic contract](feed-failure-diagnostics.md) owns its bounds.
The document execution unit emits one started and one completed
or failed event for each fetch or parse, both in `/plan-feed-ingestion` and standalone calls.
It names the actual operation and generic `document_id`, `feed_id` and
`publisher_id`. `scope: document` identifies this work; `scope: plan` identifies
aggregate orchestration, not a second fetch of that document. Worker callbacks
do not emit duplicate lifecycles. Started events have null duration; terminal
events measure elapsed milliseconds, including time waiting for a parser.
Per-document timings stay in those progress events. A plan's saved API timings
contain one elapsed collection entry, not one entry per article or a sum of
overlapping durations. Standalone document chains retain their own API timings.
Persistence emits its lifecycle around the actual write, including standalone
requests.

Article fetch and parse failure events alone may include `data.details.article_url`.
The execution unit supplies this address separately from flexible details.
The publisher removes its query and fragment, rejects credentials and signed
or token-bearing addresses, and refuses non-HTTP addresses. Started and
completed events never include article URLs. Caller-provided URL fields,
article bodies, credentials and reserved compliance markers remain refused.
Logged addresses are diagnostic data, never inputs to fetching, files or commands.

The progress report reads the event array from the current run. No later run
reads archived JSONL, so the event shape can move without a history migration.
The report displays flexible details and warns when the publisher marks an
event non-compliant.
Completed earlier files are retained after a later failure.

The optional [failure-only raw document artifact](feed-operator-api.md#failure-only-raw-document-artifact)
has a separate writer and upload. Run completion drains and closes its writer.
An append or close failure keeps completed metadata and selected text available
while marking the run incomplete; it does not replace an earlier failure.
The supervised child finishes remaining writers during shutdown before
artifact preparation. With the raw-document flag off, no raw diagnostic file
is created.

[Run diagnostics](planner-run-diagnostics.md) retain safe original execution
failures in the existing response and report. They also define the separate
private entity file for original titles and full sanitized article text.
Recognized names never enter these progress events or selection scores.

## Design rationale

The parsed text export is separate from selected text because ranking omits
valid input and the model cap removes part of the prose. Appending during
parsing needs only a set of URL keys, not another in-memory article batch.

Readable URLs are optional to keep ordinary combined summaries small and avoid
copying query strings unless requested. The option only projects existing
assignments; it does not select again or change stored data. Remove the option
and conditional projection together if readable URLs become mandatory or
unsupported.

Repeated whole-collection copies make each later article cost more as earlier
articles and discovery evidence accumulate. Indexed offer updates keep that
work independent of collection size; boundary validation still checks the
complete payload before another stage consumes it. Early preflight removes
requests that cannot download content without changing the chosen population,
the rejection ledger or the full-collection requirement.
Parser admission before HTTP also prevents avoidable deadline failures and
repeated cold worker starts. It uses the configured parser limit rather than
raising the deadline or reducing the collected population.

Recorded test runs use their fixture fetch concurrency as the parser-worker
budget. The same real pool still fills and leaves work queued, without creating
production-sized pools for tiny feeds. The scale fixture keeps the rejected
tail but admits only enough articles to fill its configured work pools.

The maintainer-directed change on 2026-10-29 permits diagnostic article
addresses only on fetch/parse failures, replacing the former blanket refusal.
The separate publisher argument prevents arbitrary details from granting that
permission. Existing document execution owns progress instead of adding a
second API wrapper or another worker event stream. This also reports empty
article extraction as failed instead of reporting only a completed worker.
The strict envelope remains shared; details remain flexible rather than
operation-specific schemas.

One supervised step gives the child the same lifetime as the HTTP client
while the planning request owns its live inputs, report capture and release.
Startup is a transient native payload, not a ledger, because no later run reads
it. Pipe closure gives the child a cleanup signal even when the supervisor
cannot deliver termination. Planning stages use actual HTTP calls to that listener. The CLI and direct
library entry start an owned ephemeral loopback listener for their stage calls
and stop it after finalization, report capture and release. Completed stages proceed immediately; neither
HTTP nor parser deadlines impose a minimum duration.

Native workers provide real extraction overlap rather than promises around
synchronous DOM work. Separate execution state prevents concurrent plans
from mixing data or clocks. Explicit independent outputs preserve useful work
without reporting a failed stage as completed planning.

Maintainer decision, 2026-10-27 UTC: the isolated planner uses a local
seven-day published-URL exclusion window. The global 730-day setting remains
unchanged for its other readers. Seven days permits the same URL to be selected
again after that window; the separate article-age limit remains unchanged.

The sources file is named through the same `inputs.sources` setting the authored
catalog uses, so the private startup settings carry it to the child and the
planner keeps one reader and one rule set. That limits the file to the checkout,
because the child resolves the path against its own working directory. A file
outside the checkout would need a second startup field and a path rule that
allows climbing; add both together if a caller ever needs one. A named file is
read only by the invocation that follows its writer, so it carries no version
stamp; `config/sources.json` keeps its own versioned contract.

The given-pages entry composes the planner's fetch, parse and input-limit units
in a script and not a route. The HTTP chain needs planner history under
`state/`, selection ranks and drops older pages, and persistence writes
selected-article ledger rows; a test needs none of that, and a route would widen
the production API for one workflow. Its request file carries no version stamp
for the same reason as a named sources file. Tier, weight and publisher come
from the catalog the planner reads, so a test's articles carry what the planner
would give them, and a rating the test cannot know is zero rather than invented.

## See also

- [Operator APIs](feed-operator-api.md)
- [Policies](feed-ingest-policies.md)
- [Planning completion](feed-ingest-audit.md)
- [Isolated workflow](../../how-to/run-feed-ingest-plan-test.md)
