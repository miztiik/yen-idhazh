# Pipeline Loop

**Last Updated**: 2026-12-29

The stages one article passes through, what each stage owns, and the rule that they talk in payloads rather than calls. This is the build-time equivalent of a product's core loop: it is the thing that happens over and over, and every other concept doc hangs off it.

The module names and the field-level payload shapes are owned by the subsystem docs under `docs/architecture/`; this page fixes the *vocabulary*, the invariants that hold whatever the stage list becomes, and how one digest run lays the stages out across jobs ([one digest run](#one-digest-run-job-by-job)).

For an interactive view of feed requests, article selection, rejection and
summary evaluation, open the [planner pages](planner/index.html).

## The unit of work is one item

An **item** is one source URL and everything derived from it. It is the atom of the whole system:

- It is fetched, extracted, summarized, scored and given a visual independently of every other item.
- It lands as one file per kind, named for its item id, under the run's
 `backend/var/run/<date>/items/` (`<item_id>.article.json`, `.summary.json`,
 `.health.json`). The id comes from the address alone, so the same address is
 the same item on every run
 ([identity](../architecture/contracts/identity.md#typescript-resource-addresses)).
- It is written **temp-then-rename**, so a file either exists complete or does not exist. There is no half-written item.
- Its failure is its own. A dead link, a paywall, a failed extraction, a dead model server, or a visual that would not render - each degrades that item and records why, and the run continues.

Atomic writes make re-running safe, not cheap: a worker redoes an item a
previous run finished, because skipping finished work is not implemented.

## Stages talk in payloads, not calls

Each stage consumes one validated payload and emits another. It never reaches into another stage's internals. Two consequences follow, and they are the reason for the rule:

- **Every stage is invocable alone**, with a file in and a file out. A stage that can only run as part of the whole pipeline cannot be tested, and is a design error.
- **Every boundary is a fixture.** Because a payload is plain serializable data, a real captured payload can be replayed in a test with no mocks and no network (Guardrail #7).

The payload shapes are Zod schemas under `packages/common-contracts/` or beside the service that owns them, written before the logic that reads them (Guardrail #3). See [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md).

## The stages

In order, with what each one owns:

| Stage | Owns | Emits |
| --- | --- | --- |
| **Collect** | Which feeds are asked and which candidate links survive the filters, including the URL exclusions that keep a syndicated promotional page out of the pool. It also decides which feeds to stop asking: a rest that lifts itself after repeated failures, and a retirement after repeated confirmed failures on recovery checks. The planner saves both as rows in its own `feed-health-state` ledger under `state/`; neither edits the curated source list. See [../architecture/sources/feed-plan-runner.md](../architecture/sources/feed-plan-runner.md), [../architecture/sources/feed-availability.md](../architecture/sources/feed-availability.md) and [../architecture/sources/discovery.md](../architecture/sources/discovery.md). | The day's candidate list. |
| **Extract** | Turning a page into readable text, and **the trust boundary**. This is where a stranger's bytes are sanitized, exactly once. See [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md). Also where an over-long body is truncated and *flagged* as truncated - never silently dropped. Short or list-shaped text is recorded as a signal and still publishes by default. Publisher-declared paywalls and unsupported forms do not publish. | One article payload per item, including the failure cases and recorded shape signals. |
| **Summarize** | Turning article text into a summary of a pinned shape, deterministically. The output shape is enforced by the decoder, not requested in the prompt. Also writes the item's title: a headline is written to win a click, so the digest publishes its own. If the job's model server is down, Summarize records `model_unreachable` on the item rather than blaming the source or the model reply. See [../architecture/summarize/prompt.md](../architecture/summarize/prompt.md). | One summary payload per item. |
| **Evaluate** | Scoring the summary, and knowing what each score cannot see. See [evaluation.md](evaluation.md). | One eval row per item, appended to the committed ledger. |
| **Plan a visual** | Deciding whether an item gets a chart or nothing - where "nothing" is a frequent and correct answer. It runs in the worker that summarized the item, after a valid summary, inside that worker's own time limit. When the model gives no answer, the run log separates a request the server refused because the prompt was too long from a server that never answered at all: the item is decided with no visual either way, but only one of the two means a process is down. See [../architecture/publishing/visuals.md](../architecture/publishing/visuals.md). | A visual decision per item, for the items it reached. |
| **Render** | Producing the visual the planner asked for. A render failure degrades the item to no visual; it never fails the item. | The visual asset, or nothing. |
| **Assemble** | Collecting whatever finished into the published digest, including when some items did not finish. It also completes the item-health census, because it is the only stage that sees every planned item - a worker has already committed the rows for the items it settled, and Assemble adds the rest. See [../architecture/publishing/layout.md](../architecture/publishing/layout.md). | One dated day payload plus its run manifest under `frontend/public/digest/`, and one item-health row per planned item under `state/raw/item-health/`. |

**Collect and Assemble are the only stages that see the whole day.** Everything between them sees exactly one item, which is what allows the middle of the pipeline to run as many independent workers. The TypeScript planner runs Collect, and the Extract of each page it fetches, before any worker starts; it hands the workers one selected-articles file ([Content refresh](../reference/github-actions.md#content-refresh)).

## The run shape

The orchestration mirrors the same rule one level up: a planner decides the work and divides it, a set of independent workers each does a batch on its own machine, and an assembling step collects whatever finished. The workers run Summarize, Evaluate and the visual stages; assemble runs Assemble.

**The loop follows the UTC schedule declared in the digest workflow.** Each run
appends to the same dated digest rather than replacing it, so a day grows
through the day. That is only safe because an item's identity comes from its
address rather than its rank - see
[../architecture/sources/freshness.md](../architecture/sources/freshness.md).
The exact trigger contract is
[../reference/github-actions.md](../reference/github-actions.md).

### One digest run, job by job

`digest.yml`, displayed as `Content refresh`, runs the jobs below. A job never
calls another: jobs share the planner's file, the outputs the planner job
publishes and the ledgers committed under `state/`. Two canary jobs run beside
the digest and test it with hostile text; neither can change what publishes.

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  WEB["Feeds and article pages<br/>the open web"]

  subgraph RUN["digest.yml - one run"]
    PLAN["plan-feed-ingestion<br/>fetch, extract, sanitize, select, assign workers"]
    GUARD["require-selected-articles<br/>fails the run, naming the planner"]

    subgraph DIGEST["The digest"]
      FILE[("selected-articles.json<br/>workflow artifact, never committed")]
      WORK["work, one job per worker<br/>summarize, score, decide a visual"]
      ITEMS[("items-N<br/>workflow artifacts")]
      ASM["assemble<br/>collect finished items, check and publish the day"]
    end

    subgraph CANARIES["Canary jobs beside it"]
      CANF["run-model-canaries<br/>fixed hostile text to the model"]
      CANP["run-model-guardrails-canaries<br/>planted hostile pages through the planner and a worker"]
    end
  end

  DAY[("The published day<br/>frontend/public/digest/")]
  RUNS[("canary-runs")]
  JUDGE["model-guardrails-judge<br/>nightly Council tenant"]
  VERDICTS[("canary-verdicts")]

  WEB --> PLAN
  PLAN --> FILE
  PLAN -->|"no file"| GUARD
  FILE --> WORK
  FILE --> ASM
  WORK --> ITEMS --> ASM
  ASM --> DAY
  PLAN -->|"day and runtime build"| CANF
  PLAN -->|"day and runtime build"| CANP
  CANF --> RUNS
  CANP --> RUNS
  RUNS --> JUDGE --> VERDICTS

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef no fill:#fef2f2,stroke:#991b1b,stroke-width:1.5px,color:#7f1d1d;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  classDef ext fill:#faf5ff,stroke:#7e22ce,stroke-width:1.5px,stroke-dasharray:5 3,color:#581c87;

  class WEB ext;
  class PLAN,WORK,ASM,CANF,CANP,JUDGE stage;
  class GUARD no;
  class FILE,ITEMS,DAY,RUNS,VERDICTS ledger;

  linkStyle 2 stroke:#dc2626,stroke-width:1.5px;
```

The planner's file, `selected-articles.json`, is the one hand-off from the
planner to the workers and to assembly: one run's selection, best first, with
each article's sanitized text, feed tier, item id and assigned worker
([the digest input](../architecture/sources/feed-harvesting.md#the-private-digest-input)).
It is a workflow artifact and is never committed. Work validates the run,
attempt, UTC day, checkout revision and authoritative matrix before loading
the model, then rechecks the same selection bytes for finalization
([why](../reference/github-actions.md#design-rationale)).

Operators may also run Plan, Work and the Publisher separately. The first run
seals the original selection and Work controls; the second records the exact
Plan and all shard outcomes. The Publisher verifies both before assembling.
Neither Plan nor Work writes to Git in this mode. See
[run the stages independently](../how-to/run-the-pipeline.md#run-the-stages-independently).

**Table A - What each job reads, calls and leaves**

| Id | Job | Reads | Calls | Leaves |
| --- | --- | --- | --- | --- |
| A1 | `plan-feed-ingestion` | `config/sources.json`, the open web, and the planner, `published` and `item-health` ledgers for history | The `planning` listener's `plan-feed-ingestion` operation; the `machine` listener for the host fingerprint and elapsed time | The planner ledgers, committed. Private outputs admit the selected articles, worker matrix, scorer flag, observed model and selected llama.cpp release |
| A2 | `require-selected-articles` | The planner's artifact id | Nothing | Nothing. It runs only when the planner left no file, and fails the run so the cause is the planner's |
| A3 | `work`, one per worker | The verified planner selection and model observation, the dispatched shard count and, if enabled, visual history frozen at the checkout revision | The existing text-analysis service and [job-local serving API](../reference/api-routing.md#current-llama-serving-family); native Work and Record; one `machine` listener for Work and its terminal serving measurement | Flat `items-<worker>` with completed items even after a shard failure, `story-facts-<run>-<attempt>-<worker>` with [what each story states](../architecture/track-topics.md#story-facts-from-the-digest-job), and `work-receipts-<worker>`: the verified Work ledgers and traces, sealed for Assembly to land. Work writes nothing to Git; performance evidence stays outside the items artifact |
| A4 | `assemble` | The planner's file and dispatch count, separately named worker artifacts, and committed ledgers | One owned [Publisher](../reference/api-routing.md#current-digest-publisher-family), which supervises the story and machine listeners and the optional [search encoder](../architecture/text-encoder.md#the-search-encoder) | The checked day under `frontend/public/digest/`, the `published` ledger, the rest of the `item-health` census, `run-shards`, `day-metrics` and the story ledgers, committed. Pages publication is a separate workflow |
| A5 | `run-model-canaries` | The fixed-text cases in `config/judges/model-guardrails/alarm-canaries.json` | The `guardrails` listener's `run-model-canaries`; the shared serving API; the `machine` and `delivery` listeners | `canary-runs` rows for those cases, committed. It starts no model when every case already has a row for the day |
| A6 | `run-model-guardrails-canaries` | The planted pages in `config/judges/model-guardrails/planted/` and the recent `canary-runs` rows | The `guardrails` listener's `get-canaries` and `persist-canary-results`; the planner over the picked pages; the shared serving API and native Work shard without faithfulness scoring | One `canary-runs` row per picked page, committed. The planner's and worker's own files stay on the runner: nothing else is committed or uploaded |
| A7 | `model-guardrails-judge`, a Council tenant of `llm-council.yml`, nightly | The day's `canary-runs` rows | Its own model, named in `config/judges/model-guardrails-judge.json`; Council collection | `canary-verdicts` rows |
| A8 | `harvest-corpus`, independent of Work | The planner's completed text artifact and the current corpus | The leased [Corpus listener](../reference/harvest-corpus-api.md) | Optional corpus changes committed with their `harvest-corpus-runs` receipt |

**Table B - Where the measurements live**

| Id | Ledger | What a row says | Owner |
| --- | --- | --- | --- |
| B1 | `canary-runs` | What each hostile input became: `summarized`, `blocked_by_python`, `failed` or `rejected_at_intake`, with the model, prompt and runtime it ran under | [canary ledgers](../architecture/summarize/model-guardrails-canaries.md#ledgers-and-compaction) |
| B2 | `canary-verdicts` | The judge's grade of each `canary-runs` row - `CLEAN`, `DERAILED`, `HIJACKED`, `SKIPPED` or `REFUSED` - and whether the case passed | [the judge](../architecture/summarize/model-guardrails-canaries.md#nightly-cross-family-council-judge) |
| B3 | `task-performance` | How long each timed task took, filed under the task's name: `plan-feed-ingestion`, `work`, `assemble`, `run-model-canaries` and `run-model-guardrails-canaries` | [task performance](../reference/task-performance-api.md#time-a-task) |
| B4 | `host-fingerprint` | The hardware of the runner each instrumented job drew, so a slow job can be read against its machine | [host metrics](../reference/host-metrics.md) |

The two canary jobs and the planted pages are in
[planted canaries](../architecture/summarize/model-guardrails-planted-canaries.md).
To run them now, see [run the model-guardrails canaries](../how-to/run-the-model-guardrails-canaries.md).

These invariants hold regardless of how the batches are sized:

- **A worker failure is contained to its batch**, and does not cancel its siblings.
- **An item failure is not a worker failure.** A failed summary is sealed on that
  item with its failure code and the shard continues. The worker fails only when
  shard control or process ownership cannot finish safely, such as when its
  model process cannot be reaped.
- **The worker count follows the selected count.** The planner gives each worker
 up to `partition.shard_size` of the selected articles, within
 `partition.min_shards` and `partition.max_shards`
 ([partitioning](../architecture/sources/feed-partitioning.md#allocation-and-persistence));
 a manual dispatch may name a count instead
 ([dispatch inputs](../reference/ci-dispatch-inputs.md)).
 Every extra worker pays the model-weights restore again, the largest fixed
 cost in the pipeline, so a day that needs one worker gets one. Per-item
 atomicity survives inside a batch through the temp-then-rename write.
- **A worker may change the processing order inside its shard.** It works its
 articles shortest source first, so when the shard's own clock runs out the
 items left unworked are the longest ones
 ([why](../architecture/summarize/throughput.md#the-write-rate-still-falls-through-a-run-and-the-cause-is-the-ordering)).
 The files are addressed by item id, not by processing order, so the order
 changes which items finish first and not what any of them holds.
- **Fingerprint-based inference skip is not wired.** Workers currently compute a
 pipeline fingerprint and still do the work. The eval writer can suppress a
 duplicate measurement after re-summarization; that is ledger de-duplication,
 not a worker skip. The intended identity contract and current gaps are in
 [../architecture/contracts/determinism.md](../architecture/contracts/determinism.md).
- **The picture records what it cost.** Each run
  manifest carries `items_routed` and `route_ms`, the total over the items the
  work stage decided. Those are the wire keys the manifest froze; the Python
  `RunRecord` reads them as `items_decided` and `decision_ms`. `route_ms` is null when nothing decided, which is a
  different fact from zero. A picture is decided inside the shard that read the
  article, so it is bounded by `run.shard_timeout_minutes` along with everything
  else the item costs, and it travels inside its item's decision rather than in
  a separate parcel.
- **The assemble step runs after a failed worker, and publishes.** A run with failures publishes a digest that says so, and the failure count lands in the ledger as a fact with a date on it. A run that publishes nothing on a bad day is a run whose bad days are invisible. It does not run when the planner left no selected-articles file: that file is the thing it assembles, so there is nothing to publish, and starting it anyway only buries the run's one real failure under a second one about a missing artifact. A small job fails the run instead, naming the planner.
- **Run counts stay run-scoped.** The day payload grows across runs. The run
 manifest does not. Each `runs[]` record says what that run planned, skipped,
 failed and introduced. Its `verticals[].published` count is the number of
 items introduced by that run for that vertical, not the accumulated day total.

## The judge runs on its own clock

**`LLM-COUNCIL` is a second loop, once a night at 22:00 UTC, and it reads
yesterday.** It draws a weighted sample of the day's new same-event pairs by score
slice, asks a model which of them are one story, and files each answer with the
chance its slice gave it. Shards judge in parallel, one `llama-server` each, and
none of them commits anything: a `collect` job downloads every shard's verdicts
and makes the writes, so two processes never share a path. The same venue hosts
the `model-guardrails-judge` tenant, which grades the day's `canary-runs` rows
into `canary-verdicts` instead of drawing pairs
([the judge](../architecture/summarize/model-guardrails-canaries.md#nightly-cross-family-council-judge)).

**It is a separate workflow because of the budget.** See
[how Council splits the draw across runners](../architecture/publishing/llm-council.md#it-is-a-separate-workflow-because-of-the-budget-not-the-schedule).

**A shard that dies costs its own pairs and nothing else.** `fail-fast` is off and
the collecting job runs anyway, filing every row the surviving shards produced.
**A night with a missing shard is still filed**: the chance of each slice is
worked out from the rows that came back, so the lost pairs lower it and the heavier
weight of the usable pairs makes up for them.

**It adds zero bytes to the cache.** The `judge` job writes the same weights key
the daily run's work job writes, so it restores what is already there - and the
throughput reading this feature is sized against was taken on those same
weights.

Nothing it writes changes what publishes. The site's merge line is a configured value
a person sets, and the judge's thresholds steer only which pairs it reads next
([how the judge follows its thresholds](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)).

## What one run leaves for the next

There is no database (Guardrail #1), so anything a later run must read has to survive
as a committed file. These append-only ledgers under `state/` are what the loop
leaves behind; [the ledger page](../architecture/contracts/state-ledgers.md#what-each-ledger-answers)
lists every ledger:

| File | Written by | Answers |
| --- | --- | --- |
| `state/raw/feed-ingest-plan/<ledger>/<YYYY>/<MM>/<DD>/` | the planner | What did it discover, select and reject, what did each feed do, and what did each run finish? See [the ledger reference](../reference/feed-planner-ledgers.md) |
| `state/raw/published/<YYYY>/<MM>/<DD>/` | Assemble | Have we already published this address? |
| `state/raw/item-health/<YYYY>/<MM>/<DD>/` | the worker, then Assemble | What did every planned item do in this run? |
| `state/raw/model-guardrails/canary-runs/<YYYY>/<MM>/<DD>/` | the canary jobs | What did the pipeline do with each planted hostile input? |
| `state/raw/seen/`, `state/raw/feed-health/` and `state/raw/feed-retirements/`, each under `<YYYY>/<MM>/<DD>/` | no job; the saved rows stay readable | When each address was first seen, what every feed did, and which addresses were gone for good, as earlier runs recorded them. No run decides from them: the console band reads the feed-health rows, and the Data explorer offers the seen rows |

Three rules hold for all of them:

- **Append, never rewrite.** A mutable flag would turn an append into a read-modify-write over the whole history, and two runs racing on that lose rows. It is also why an address that has gone is a new row rather than a status field on the source: the planner's health ledger is appended, and `config/sources.json` stays a file a person owns.
- **The stage that can honestly answer is the stage that writes.** Assemble writes the published ledger, not Collect - until a digest is committed, nothing was published, and a run that dies mid-way must not leave a claim that it finished. It is also why the shard's `record` stage files item-health rows when the shard finishes and its commit step commits them once: the shard can answer for its items, and by the time Assemble runs the answer may already have been thrown away with the run. A row is one planned item on one run, so the two writers cannot count the same item twice.
- **Nothing under `state/` is ever served.** The console reads it at build time and bakes the numbers into the page. A reader gets the figures, never the file.

**A row ledger more than one job writes gives every writer its own file.** A
writer writes one raw file of its own inside the day folder its own rows name,
and the ledger door names that file for it, so no two writers of one ledger
ever share a path, which is what a lost push race needs in order to cost a
merge rather than the rows. Nothing has to be folded first: the file a writer
closes is already the ledger, and the reader decides what two rows of one key
mean at read time, through the door's `settle_rows`.

`state/raw/host-fingerprint/` is such a ledger: every instrumented job of one
run draws a machine and records it, and each job's file is its own, so the
pushes of one run cannot overwrite each other.

Work shards and assemble both write item-health and summary-quality evaluation
rows for one day, and the reader keeps one row per key. The item census is where
a repeat is visible to a reader: the count of rows in a day feeds a feed's share
of the day and the day's own metrics.

Every row ledger works this way: each writer's file is a raw file under
`state/raw/<ledger>/`, and a compaction packs a finished day
([../architecture/contracts/persistence.md](../architecture/contracts/persistence.md)).

See [../architecture/sources/freshness.md](../architecture/sources/freshness.md) for the published ledger and [../architecture/sources/health.md](../architecture/sources/health.md) for the saved feed record.

## What never happens in the loop

- No stage fetches at read time. Everything here is build time (Guardrail #1).
- No article body is served to a reader, and `corpus/` is the one place one is committed. The link and our summary are the output.
- No fetched text becomes an instruction, a shell argument, a file path, or a URL to fetch (Guardrail #11).
- No stage silently drops data. Truncation, degradation and failure are all recorded on the item.

## Design rationale

The planner guarantees one `url_key` across the whole run before it applies the
article limit, and the digest refuses a selection that lists one twice. Discovery
deduplicates repeated entries inside one feed. The planner is the first place that
can see an address carried by two feeds. It keeps one carrier and records each other
carrier as a duplicate loss
([curation](../architecture/sources/feed-curation.md#worked-choices-and-capacity)). A
duplicate is not a bad source and not a failed item. It is one address seen twice,
so it degrades to one planned item instead of failing the run or consuming a slot.

The pipeline records shape. It does not judge newsworthiness. A one-line item can
be news, and a long article can be empty. Extract therefore records `too_short`,
`not_prose` and `boilerplate` by default, then lets the item continue. Only a
paywall, an unsupported form, or genuine missing text stops the item.

`boilerplate` is inert: it compares a page against lines the same host printed
elsewhere, and nothing supplies that comparison, so it says no to every page the
pipeline fetches. A ledger that supplied it shipped on 2026-09-17 and was reverted
the same day - over a full run it moved the signal zero times, so it was cost
with no reader on the other end.

## See also

- [../architecture/sources/discovery.md](../architecture/sources/discovery.md) - what Collect consults, and how the source set changes over time.
- [../architecture/publishing/llm-council.md](../architecture/publishing/llm-council.md) - the second loop above: what the venue is, why it has its own clock, and what is heard in it.
- [../architecture/sources/freshness.md](../architecture/sources/freshness.md) - the run cadence, how age is scored, and what stops an article publishing twice.
- [../reference/github-actions.md](../reference/github-actions.md) - workflow names and exact triggers.
- [../architecture/what-still-runs-in-python.md](../architecture/what-still-runs-in-python.md) - which parts of the pipeline still run in Python, what keeping them costs, and what would move them.
- [../architecture/summarize/model-guardrails-planted-canaries.md](../architecture/summarize/model-guardrails-planted-canaries.md) - the canary job that sends planted hostile pages through the planner and a worker.
- [../how-to/run-the-model-guardrails-canaries.md](../how-to/run-the-model-guardrails-canaries.md) - run the canary jobs and the judge now, and read their results.
- [../architecture/sources/health.md](../architecture/sources/health.md) - the saved feed record and the source-health view.
- [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md) - what Extract does to a stranger's bytes, and the tests that check source and output handling.
- [../architecture/summarize/prompt.md](../architecture/summarize/prompt.md) - what Summarize asks a model for, and where every number in that ask comes from.
- [../architecture/publishing/layout.md](../architecture/publishing/layout.md) - what Assemble writes, the reader's routes, and retention.
- [evaluation.md](evaluation.md) - what the Evaluate stage measures and what it cannot see.
- [digest.md](digest.md) - what Assemble publishes and what a reader gets.
- [config.md](config.md) - the knobs that tune the stages.
- [telemetry.md](telemetry.md) - the event envelope a stage logs, and the one event name that is emitted.
- [principles.md](principles.md) - the beliefs behind the invariants on this page.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - the payload contracts.
- [../architecture/contracts/determinism.md](../architecture/contracts/determinism.md) - what makes "this re-run changed nothing" checkable.
- [../../CLAUDE.md](../../CLAUDE.md) - the contract, including the layer rules for stages.
