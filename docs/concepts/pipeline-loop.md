# Pipeline Loop

**Last Updated**: 2026-12-11

The stages one article passes through, what each stage owns, and the rule that they talk in payloads rather than calls. This is the build-time equivalent of a product's core loop: it is the thing that happens over and over, and every other concept doc hangs off it.

The concrete stage list, the module names and the field-level payload shapes are owned by the plan-doc and by the subsystem docs under `docs/architecture/`; this page fixes the *vocabulary* and the invariants that hold whatever the stage list becomes.

## The unit of work is one item

An **item** is one source URL and everything derived from it. It is the atom of the whole system:

- It is fetched, extracted, summarized, scored and given a visual independently of every other item.
- It lands as one file per item under a predictable path - the day, the vertical,
 and the item's ordinal within that vertical. Identity for dedupe is a field on
 the payload, never a path segment. Worker skip is not implemented.
- It is written **temp-then-rename**, so a file either exists complete or does not exist. There is no half-written item.
- Its failure is its own. A dead link, a paywall, a failed extraction, a dead model server, or a visual that would not render - each degrades that item and records why, and the run continues.

Atomic writes make re-running safe, not cheap. The worker can redo completed
items because per-item `WorkIdentity` skip is not implemented yet.

## Stages talk in payloads, not calls

Each stage consumes one validated payload and emits another. It never reaches into another stage's internals. Two consequences follow, and they are the reason for the rule:

- **Every stage is invocable alone**, with a file in and a file out. A stage that can only run as part of the whole pipeline cannot be tested, and is a design error.
- **Every boundary is a fixture.** Because a payload is plain serializable data, a real captured payload can be replayed in a test with no mocks and no network (Guardrail #7).

The payload shapes are Pydantic models under `backend/idhazh/contracts/`, written before the logic that reads them (Guardrail #3). See [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md).

## The stages

In order, with what each one owns:

| Stage | Owns | Emits |
| --- | --- | --- |
| **Collect** | Which sources are consulted and which candidate links survive the filters, including the address markers that keep a syndicated promotional page out of the pool. Honours `robots.txt`; never touches a paywalled or login-walled source. It also decides which feeds to stop asking: a rest that lifts itself after repeated failures, and a retirement after repeated confirmed failures on recovery checks. Both are rows under `state/`; neither edits the curated source list. See [../architecture/sources/discovery.md](../architecture/sources/discovery.md), [../architecture/sources/feed-availability.md](../architecture/sources/feed-availability.md) and [../architecture/sources/health.md](../architecture/sources/health.md). | The day's candidate list. |
| **Extract** | Turning a page into readable text, and **the trust boundary**. This is where a stranger's bytes are sanitized, exactly once. See [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md). Also where an over-long body is truncated and *flagged* as truncated - never silently dropped. Short or list-shaped text is recorded as a signal and still publishes by default. Publisher-declared paywalls and unsupported forms do not publish. | One article payload per item, including the failure cases and recorded shape signals. |
| **Summarize** | Turning article text into a summary of a pinned shape, deterministically. The output shape is enforced by the decoder, not requested in the prompt. Also writes the item's title: a headline is written to win a click, so the digest publishes its own. If the job's model server is down, Summarize records `model_unreachable` on the item rather than blaming the source or the model reply. See [../architecture/summarize/prompt.md](../architecture/summarize/prompt.md). | One summary payload per item. |
| **Evaluate** | Scoring the summary, and knowing what each score cannot see. See [evaluation.md](evaluation.md). | One eval row per item, appended to the committed ledger. |
| **Plan a visual** | Deciding whether an item gets a chart or nothing - where "nothing" is a frequent and correct answer. It stops at its own budget rather than waiting to be killed, and it visits the best story first so what it cannot reach is the day's weakest items. When the model gives no answer, the run log separates a request the server refused because the prompt was too long from a server that never answered at all: the item is decided with no visual either way, but only one of the two means a process is down. See [../architecture/publishing/visuals.md](../architecture/publishing/visuals.md). | A visual decision per item, for the items it reached. |
| **Render** | Producing the visual the planner asked for. A render failure degrades the item to no visual; it never fails the item. | The visual asset, or nothing. |
| **Assemble** | Collecting whatever finished into the published digest, including when some items did not finish. It also completes the item-health census, because it is the only stage that sees every planned item - a worker has already committed the rows for the items it settled, and Assemble adds the rest. See [../architecture/publishing/layout.md](../architecture/publishing/layout.md). | One dated day payload plus its run manifest under `frontend/public/digest/`, and one item-health row per planned item under `state/item-health/`. |

**Collect and Assemble are the only stages that see the whole day.** Everything between them sees exactly one item, which is what allows the middle of the pipeline to run as many independent workers. The TypeScript planner runs Collect, and the Extract of each page it fetches, before any worker starts; it hands the workers one selected-articles file ([Content refresh](../reference/github-actions.md#content-refresh)).

## The run shape

The orchestration mirrors the same rule one level up: a planning step decides the work and divides it, a set of independent workers each does a batch on its own machine, and an assembling step collects whatever finished.

**The loop follows the UTC schedule declared in the digest workflow.** Each run
appends to the same dated digest rather than replacing it, so a day grows
through the day. That is only safe because an item's identity comes from its
address rather than its rank - see
[../architecture/sources/freshness.md](../architecture/sources/freshness.md).
The exact trigger contract is
[../reference/github-actions.md](../reference/github-actions.md).

Four invariants hold regardless of how the batches are sized:

- **A worker failure is contained to its batch**, and does not cancel its siblings.
- **The batch size is a measured decision, not a preference.** It is set by how
 long loading the model takes relative to how long an item takes - if loading
 dominates, the batch is too small. Per-item atomicity survives inside a batch
 through the temp-then-rename write.
- **A worker may change the processing order inside its shard.** It currently
 takes its assigned items from the planner's file, then sorts the items that can be
 summarized by prompt band before the model loop. The files are addressed by
 item id, not by processing order, so grouping same-band prompts changes cache
 locality and not correctness.
- **Fingerprint-based inference skip is not wired.** Workers currently compute a
 pipeline fingerprint and still do the work. The eval writer can suppress a
 duplicate measurement after re-summarization; that is ledger de-duplication,
 not a worker skip. The intended identity contract and current gaps are in
 [../architecture/contracts/determinism.md](../architecture/contracts/determinism.md).
- **The picture records what it cost.** Each run
  manifest carries `items_routed` and `route_ms`, the total over the items the
  work stage decided. Those are the wire keys the manifest froze; the Python is
  `items_decided` and `decision_ms`. `route_ms` is null when nothing decided, which is a
  different fact from zero. There is no stage clock any more: plan 11 row #6
  retired the separate `visuals` job and its 40-minute budget, so a picture is
  decided inside the shard that read the article and is bounded by
  `run.shard_timeout_minutes` along with everything else the item costs. The
  budget existed because a job killed at its own timeout skips its upload step
  and therefore discards every decision it had already made - measured on
  2026-08-25, 88 decided items and 9 rendered charts thrown away, and the day
  published 145 items with no visuals at all. A shard now uploads what it drew
  with the items it summarized, so there is no separate parcel to lose.
- **The assemble step runs after a failed worker, and publishes.** A run with failures publishes a digest that says so, and the failure count lands in the ledger as a fact with a date on it. A run that publishes nothing on a bad day is a run whose bad days are invisible. It does not run when the planner left no selected-articles file: that file is the thing it assembles, so there is nothing to publish, and starting it anyway only buries the run's one real failure under a second one about a missing artifact. A small job fails the run instead, naming the planner.
- **Run counts stay run-scoped.** The day payload grows across runs. The run
 manifest does not. Each `runs[]` record says what that run planned, skipped,
 failed and introduced. Its `verticals[].published` count is the number of
 items introduced by that run for that vertical, not the accumulated day total.

## The judge runs on its own clock

**`LLM-COUNCIL` is a second loop, once a night at 22:00 UTC, and it reads
yesterday.** It draws a weighted sample of the day's new same-story pairs by score
slice, asks a model which of them are one story, and files each answer with the
chance its slice gave it. Shards judge in parallel, one `llama-server` each, and
none of them commits anything: a `collect` job downloads every shard's verdicts
and makes the writes, so two processes never share a path.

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
as a committed file. These append-only ledgers sit under `state/`:

| File | Written by | Answers |
| --- | --- | --- |
| `state/raw/feed-ingest-plan/<ledger>/<YYYY>/<MM>/<DD>/` | the planner | What did it discover, select and reject, what did each feed do, and what did each run finish? See [the ledger reference](../reference/feed-planner-ledgers.md) |
| `state/raw/published/<YYYY>/<MM>/<DD>/` | Assemble | Have we already published this address? |
| `state/raw/item-health/<YYYY>/<MM>/<DD>/` | the worker, then Assemble | What did every planned item do in this run? |
| `state/raw/seen/`, `state/raw/feed-health/` and `state/raw/feed-retirements/`, each under `<YYYY>/<MM>/<DD>/` | no job; the saved rows stay readable | How old was an undated article, what did every feed do, and which addresses were gone for good, as the Python Collect stage recorded them |

Three rules hold for all of them:

- **Append, never rewrite.** A mutable flag would turn an append into a read-modify-write over the whole history, and two runs racing on that lose rows. It is also why an address that has gone is a new row rather than a status field on the source: the retirement ledger is appended, and `config/sources.json` stays a file a person owns.
- **The stage that can honestly answer is the stage that writes.** Assemble writes the published ledger, not Collect - until a digest is committed, nothing was published, and a run that dies mid-way must not leave a claim that it finished. It is also why the shard's `record` stage files item-health rows when the shard finishes and its commit step commits them once: the shard can answer for its items, and by the time Assemble runs the answer may already have been thrown away with the run. A row is one planned item on one run, so the two writers cannot count the same item twice.
- **Nothing under `state/` is ever served.** The console reads it at build time and bakes the numbers into the page. A reader gets the figures, never the file.

**A row ledger more than one job writes gives every writer its own file.** A
writer writes one raw file of its own inside the day folder its own rows name,
and the ledger door names that file for it, so no two writers of one ledger
ever share a path, which is what a lost push race needs in order to cost a
merge rather than the rows. Nothing has to be folded first: the file a writer
closes is already the ledger, and the reader decides what two rows of one key
mean at read time, through the door's `settle_rows`.

`state/host-fingerprint/` was the first ledger through it, from 2026-09-17. Ten
jobs of one run each draw a machine and each record it, and on 2026-09-16 those
ten pushes raced and left the day file with nothing but its header.

Work shards and assemble both write item-health and summary-quality evaluation
rows for one day, and the reader keeps one row per key. The item census is where
a repeat is visible to a reader: the count of rows in a day feeds a feed's share
of the day and the day's own metrics.

**A staging directory sat above all of them until 2026-09-22 and is gone.** A
writer filed into `state/segments/` and a later fold read it into one head file
a day, which left every ledger with one path two runs of one day both computed
bytes for. Every row ledger has since moved to the ledger door: each writer's
file is a raw file under `state/raw/<ledger>/`, and a compaction rather than a
fold packs a finished day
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
paywall, an unsupported form, or genuine missing text stops the item. Authority:
Maintainer override O3.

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
- [../architecture/sources/health.md](../architecture/sources/health.md) - what every feed did on every run, and the quarantine that reads it.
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
