# Saved Feed Health

**Last Updated**: 2026-12-18

What the saved feed-health, feed-retirements and item-health rows say about a source, what the saved source-health view publishes from them, and what the console draws from both. No run decides anything from these rows.

## Where current rest and retirement happen

The TypeScript planner rests and retires feeds from its own `feed-health-state` ledger. [feed-availability.md](feed-availability.md) owns those rules and the `availability` block of `config/feed-ingest-plan.json` that sets them, and [feed-plan-runner.md](feed-plan-runner.md) says how a planner run applies them. The planner's outcomes are in Data Explorer as `feed-health-state`; its [ledger contract](../../reference/feed-planner-ledgers.md#c-feed-health-state) lists the cells.

The rows on this page are earlier evidence. No run rests, retires, skips or ranks a feed from them, and none counts feeds against a floor from them. In the source list a feed is retired only by a person: move its feed from `feeds` to `retired` in `config/sources.json` and set `status: retired` and `retired_on`. The retired entry keeps the feed's id and endpoint, so saved items still resolve its name.

## What the saved rows are

Three ledgers describe how a source behaved. The ledger door files each one ([../contracts/persistence.md](../contracts/persistence.md#the-ledgers-on-the-door)) and the gardener keeps packing them ([../publishing/ledger-compaction.md](../publishing/ledger-compaction.md)).

| Ledger | One row is | Filed by | Read by |
| --- | --- | --- | --- |
| `feed-health`, under `state/raw/feed-health/` and `state/compact/feed-health/` | one feed read in one run | the former Python plan stage; no job files one now | the source-health publisher, the console band and the Voices failure panel |
| `feed-retirements`, under `state/raw/feed-retirements/` and `state/compact/feed-retirements/` | one feed address a run stopped asking | the former Python path; no job files one now | the source-health publisher |
| `item-health`, under `state/raw/item-health/` and `state/compact/item-health/` | one planned item in one run | the work shards and assemble ([item-health.md](item-health.md)) | the view's publishing record |

The source-health publisher is `backend/idhazh/telemetry/publish/source_health.py`. It turns the three ledgers into one browser-safe view ([below](#four-facts-about-one-address-published-as-four-facts)). Nothing writes the first two ledgers now, so the rows already saved are the whole record. The committed `feed-retirements` ledger holds no row.

## One feed read, one row

The former Python plan stage filed one row per feed per run, whether or not the run published. The days a source is worth measuring on are the days a run went badly, and a failure count only reads against the reads it is out of. The cells:

| Cell | What it answers |
| --- | --- |
| `run_id`, `date`, `feed_id`, `checked_at` | Which run read which feed, on which UTC day, at which UTC instant. |
| `outcome` | One of the six outcomes below. |
| `status` | The HTTP status, when the request got far enough to have one. |
| `items` | Entries the feed yielded. Zero beside `ok` is a feed that parses to nothing. |
| `detail` | Our own one-line reason, never the response body. |
| `endpoint_key` | Which address was asked: the sha256 of the configured feed URL, so a feed whose URL is edited is a different endpoint with no inherited record. |
| `robots_outcome`, `robots_checked_at`, `robots_status` | What the site's `robots.txt` said (`allowed`, `denied`, or `unreachable` when permission could not be established), when permission was established, and what `robots.txt` itself answered with. No producer writes them now: the reader that did is retired, and they stay so the rows it wrote stay readable. |
| `target_attempted` | Whether the feed address itself was requested. False for a read that stopped at `robots.txt` or rested the feed. |
| `publisher_id` | The curated publisher identity known when the row was made. |

A row saved before a cell existed carries it empty. Empty says the older run never looked: it is not `allowed`, not a zero and not an identity recomputed from today's `config/sources.json`, because the configured URL may have moved since. A row with no `endpoint_key` cannot say which address it asked, so the publisher ignores it when it reads permission.

## Six outcomes, deliberately coarser than HTTP

What a later reading needs is whether the address is worth asking again. `403` and `404` answer that the same way; `503` answers it differently.

| Outcome | What it means | Counts against the feed |
| --- | --- | --- |
| `ok` | The feed answered and parsed | **Only if it returned zero items** |
| `robots_denied` | `robots.txt` said no, or could not be read. No producer writes it now; older rows keep it. | No |
| `blocked` | We were refused | Yes |
| `permanent` | Gone, and staying gone | Yes |
| `transient` | Timed out, or the host was briefly unwell | Yes |
| `skipped` | We did not ask - the feed was resting | No |

## Eight kinds of evidence, three effects

A read can add a strike, leave the streak - the strikes since the last read that carried entries - where it is, or end it. "Counts against the feed" in the table above answers only the first.

| Evidence | Effect on the streak |
| --- | --- |
| A success carrying entries | **Ends it.** The address answers now. |
| A success carrying nothing | Adds one strike |
| `blocked` | Adds one strike |
| `permanent` | Adds one strike |
| `transient` | Adds one strike |
| A robots refusal | Leaves it where it is |
| A `robots.txt` we could not read | Leaves it where it is |
| A rest | Leaves it where it is |

Three of those rows carry the whole rule.

**A `200` that parses to no entries counts as a failure.** The most common way a feed dies is not a 500. It is a silent reshape that still returns 200 and an empty list. An empty answer costs the digest exactly the articles a refusal would, so it is measured the same way. Every other failure mode is visible in a log line when it happens; a feed that quietly stops carrying entries looks healthy in every single run and shows only as a shape across runs, which is what a ledger is for.

**A robots result adds no strike and clears none.** The source is working exactly as it asked to be treated, so counting a refusal as a failure would punish a site for saying no. Clearing the streak on a refusal would let a dead address behind a site that says no launder its record on the run after every failure. Neither robots answer asked the feed whether it still works, so neither is evidence about the address either way.

**Only a read that carried entries clears the streak, and it clears the whole streak at once.** The streak answers one question - is this endpoint broken now - and a source that just delivered articles is not broken. Decrementing one success at a time would leave a feed that recovered on the fifth day still reading as resting on the ninth, for failures it has already answered. Nothing is forgotten by clearing it: the ledger keeps every old failure, and the reliability factor still counts it inside its window.

## How a saved feed reads as resting, failing or answering

The source-health publisher and the console band label each feed from its settled rows with one rule: `discover.resting` over the strike count in `health_order.availability_evidence`. It reads `collect.availability_strikes_before_rest`, called N here (5 in the committed config). No run rests a feed by it; the label describes what the saved rows show.

| Label | What the saved rows show |
| --- | --- |
| `resting` | At least N strikes since the last read that carried entries, and fewer than N `skipped` rows at the end of the record. Once N `skipped` rows have followed, the feed reads as asked again. |
| `failing` | At least one strike since the last read that carried entries, and not resting. |
| `answering` | No strike since the last read that carried entries. |
| `never_asked` | Nothing on record but rests and robots answers. Neither asked the feed whether it works, so it is neither working nor broken. |
| `unavailable` | The saved history cannot prove an answer: fewer than 31 recorded days (`ledger.HEALTH_WINDOW_DAYS`), a file set aside unread, or saved times that overlap so the order of reads is not proved. |

**One number starts a rest and the same number ends it**, because there is one question here - how much evidence is enough - and a second number would be a second answer to it. A `skipped` row is the record the former plan stage left when it held a feed back. It neither adds a strike nor clears one, so the count picks up where it left off.

**A partial history proves no rest.** A partial input can omit a successful read, or enough `skipped` rows to lift the rest, so a visible tail of failures could hide a later success or rest cycle. The publisher reports `unavailable` for every feed rather than name a state on evidence it cannot verify.

## One row per feed per run, enforced rather than assumed

`(run_id, feed_id)` is what makes two rows the same record (`ledger.FEED_HEALTH_KEY`). A feed is read once in a run, so two rows under one key are two accounts of one event.

- **A re-run replaces its first try.** Two attempts at one job are one work unit, and the door keeps the file of the higher attempt whole ([../contracts/persistence.md](../contracts/persistence.md#reading-a-raw-ledger)). Packing a day settles it the same way.
- **Two writers that are not attempts at one work unit settle by `contracts.feed_health.supersedes`**, reached through `ledger.FEED_HEALTH_RULE`. The read that carried entries wins, whichever row is newer: an account that got articles is the read that happened, and an empty one against an address that had just delivered describes that read rather than the feed. Between two rows that agree on that, the later `checked_at` wins. A tie leaves the row already on record.
- **Every reader settles before it counts.** `discover.settled` serves the publisher and the band, and `settled` in `frontend/src/lib/feed-health.ts` serves the console. One committed fixture, `tests/fixtures/feed-health/one-result-per-run.csv`, drives both, because two rules over one file are how a page ends up contradicting the saved record.

## The saved retirement row

`state/raw/feed-retirements/<YYYY>/<MM>/<DD>/` files each address a run stopped asking under the day it was retired, because the row has no `date` field. No job files one now and the committed ledger holds none, so the view marks no source retired. One row is one endpoint: the feed id, the endpoint key, `retired_on`, `decided_by_run`, the cause and the evidence. `ledger.load_retirements` reads every file and keeps the first row of each address.

Two causes exist, and each fills its own evidence cell:

| Cause | What it meant | Evidence cell |
| --- | --- | --- |
| `http_410` | The server reported `410 Gone` | `evidence_run_ids`: the distinct runs that read the `410`, oldest first |
| `low_yield` | A source that answered stayed under `collect.source_yield_alarm_point` for the dwell, `collect.source_quality_dwell_days` running days | `evidence_dates`: the distinct complete days it stayed under the mark |

A row carries exactly one of the two cells, so a retirement is never one nobody can check: a `410` is a run's reading of an address, and a low yield is a day's share. A cell names distinct runs or days, and a repeated one is refused, because one bad afternoon retrying itself would otherwise look like several runs.

The row is keyed on the endpoint and not on the feed. The publisher matches a configured feed to a row by the sha256 of its URL, so renaming a feed keeps its saved retirement and editing its URL reads as not retired.

## From item outcome to feed rest or retirement

An item never rests or retires a feed. It either publishes or stops at a stage, and its item-health row becomes evidence about the source. That evidence feeds the publishing record below and decides nothing.

| Evidence | What it does now |
| --- | --- |
| An item publishes | Counts for the source in the publishing record. |
| An item fails for a reason the source owns | Counts against it in the publishing record. |
| An item fails for a reason that is ours or neutral | Counts for neither. |
| A feed read fails or returns nothing | The planner's availability rules rest or retire the feed ([feed-availability.md](feed-availability.md)). |
| A person reviews the evidence | Keep the feed active, lower its `weight` and observe, or move it from `feeds` to `retired`. Wait for `collect.source_yield_min_complete_days` complete days first: below that a yield is an estimate (Guardrail #10). |

## Four facts about one address, published as four facts

Permission, availability, retirement and the publishing record are decided from four different rows, and the publisher writes them together to `frontend/public/source-health.json` (`SourceHealthView`). Three Voices panels read it at build time: `Saved source health and yield`, `Saved source retirement evidence` and `Saved feed ranking discounts` ([what the route draws](../publishing/who-supplied-the-day-and-which-feeds-failed.md)).

| Column | What it answers | Read from |
| --- | --- | --- |
| Permission | What did the site's own `robots.txt` last say? | `robots_outcome` on the newest keyed feed-health row that carries a robots answer |
| Reading | Was the address answering at its last saved read? | the settled feed-health rows, labelled as above |
| Retirement | Does the saved retirement ledger hold this address? | `state/raw/feed-retirements/` |
| Publishing record | What was it offered, and what did it publish? | item-health |

Permission is `allowed`, `denied`, `unreachable`, `unrecorded` (no saved row records an answer for the address, which is not the same fact as `allowed`) or `unavailable` (the newest answers disagree, so the latest is not proved). No run asks a site's robots file now, so Permission is the last answer the saved rows record and it does not move. A saved row may carry the old catalog cohort as `vertical`; a new publication omits it.

**No column combines two of them.** One credibility score across the four was refused: they are four questions with four remedies, and one number tells an operator that something is wrong and nothing about what to do.

**The reliability factor rides beside the four and is not a fifth fact of the same kind.** A row's `reliability` is how often the feed's reads carried entries over `collect.reliability_window_days`, from `telemetry.source_health.feed_reliability`, and never below `collect.reliability_floor`. It is 1.0 when `reliability_reads` is 0, which says no evidence rather than a perfect record. The page draws the published factor and does not reduce the rows again, because a second derivation of one factor is two verdicts. The planner keeps its own reliability in `feed-health-state` ([feed-availability.md](feed-availability.md)).

**Every state names what the reader loses while it holds.** A state named and not costed is a state nobody can weigh, so the console prints the cost beside each count.

**The file is a projection and never control state.** Nothing in the pipeline reads it back, and nothing fetches it: the console reads it at build time, so it is prerendered with every other panel on the route. Delete it and each of the three panels says in place of its rows that nothing saved is available, while a run behaves exactly as it did. That is also why the console renders the view rather than re-deriving retirement in TypeScript: two reducers over one record are two answers.

**The committed file is a saved snapshot.** Its `run_id` and `generated_at` name the run that published it. Assemble and a republish of a saved day publish the console band but skip this projection, so a normal run does not refresh it. The module still writes a view when someone runs it by hand.

**The private cells are absent by construction rather than by filtering.** `SourceHealthView` has no field that could hold a feed URL, an item URL, a `url_key`, an `endpoint_key`, a ledger `detail` cell, the status `robots.txt` answered with or a robots body, and an import guard in the contract fails where such a field would be written. The page needs derived states and counts, not private addresses, keys and diagnostics. A projection spelled as a dict of names gains a cell by a one-word edit and nothing refuses it (Guardrail #11).

### The publishing record counts addresses, not rows

**An opportunity is one distinct address on a complete UTC date.** A date can run several times and a retried address writes a row on each attempt, so counting rows would multiply both sides of the ratio by however often the schedule fired. A publication is that same address reaching publish on any attempt of that date.

**Today is never a complete date.** The run is still working, so its addresses have not all been attempted, and counting them would report every source as having failed work it has not reached.

**A source-owned loss is reported beside the two counts and never subtracted from either.** `ItemHealthRow.counts_against_source` decides what the source owns; a model that would not answer and a prompt that would not fit are ours. Subtracting a loss from the opportunities and then reporting it would count one lost article twice.

**Only item-health rows that carry a saved `vertical` - the carrying feed's own cohort word - are counted.** Rows from selected-article work carry none, so they do not enter this record. The view lists only the feeds a curator left active.

**Below `collect.source_yield_min_complete_days` the page prints counts and says the record is too short to read as a rate.** That setting is both how far back the record reads and how much of it is enough, because there is one question here and a second number would be a second answer. Hiding the record until then was refused: a record nobody can see is one nobody notices is short.

## Per-source yield is measured over complete days

Feed health says whether a source answered. It does not say whether that source yields publishable items: one source can answer cleanly and still produce planned items that fail at fetch, extract or summarize. **Reliability asks whether the door opened; yield asks whether anything was behind it.**

- **The denominator is the addresses the source itself decided** - its publications plus its own losses - and never `opportunities`. A model that would not answer, a rate limit and a robots refusal all cost an opportunity, and none of them is the source's doing. `SourceHealthRow.decisions` and `SourceHealthRow.source_yield` are derived properties rather than stored fields, so the payload gains nothing and the two halves cannot disagree. A source that decided nothing has no yield, because 0 of 0 is not zero.
- **Two settings set the bar**, both in `config/idhazh.json`: `collect.source_yield_alarm_point` (0.5) is the share under which a day counts as under the mark and a source as below the bar, and `collect.source_yield_alarm_min_decisions` (30) is the decisions a source needs before it is judged. A low yield and a low volume are independent axes, and without the decisions floor a thin record would flag a working source.
- **A source is below the bar** when it is allowed, answering and not retired, has enough decisions and its yield is under the point. The view's headline names the worst figure first: feeds discounted to the reliability floor, then sources below the bar, then a count of figures not computed yet. A resting or refused source is already a visible state, and naming it as below the bar would report the symptom over the decision.
- **A yield number reaches no decision.** Nothing reads the view back, so it moves no rank, request or lifecycle state.

**The maturity flag describes the whole record, not each source.** The publishing record counts dates across the item-health input, and `SourceHealthView.yield_readable` is one flag for that shared span. A new feed does not acquire thirty observed days because other feeds supplied them. Per-feed maturity is not in the current contract and must not be claimed from this flag.

**A saved endpoint retirement and a curated retirement are different facts.** The view's `retired` field means the saved retirement ledger holds the feed's address, not that a person moved the source to `retired`. A curated retirement leaves the view in any later publication, while its tombstone and its saved rows remain. Curation dates and reasons belong on `FeedDef`, not on every feed-health observation.

## The run never edits the source list

Retirement of a **source** is a person moving a feed into the `retired` key of `config/sources.json`. A saved retirement row is evidence about an address and not curation: a run may write evidence about curation and may never write curation. A run that could edit config could remove sources nobody chose to drop, in a commit nobody reviewed. Evidence stays in rows under `state/`, where a person can read it, argue with it and act on it by editing one line.

## Who reads the saved rows

- **The source-health publisher** reads the newest 31 recorded days of `feed-health` (`ledger.HEALTH_WINDOW_DAYS`, or `collect.reliability_window_days` when that is wider), every `feed-retirements` row, and the newest `collect.source_yield_min_complete_days` recorded days of `item-health`. A day counts when the ledger holds a row for it, so a quiet calendar day never shortens a read, and a feed-health or item-health read opens no more files as the ledger grows (Guardrail #12).
- **The console band** reads the feed-health days the widest console window preset reaches and counts feeds resting, failing and unread by the same settlement and labels.
- **The Voices failure panel** reads the packed `state/compact/feed-health/` rows at build time. It asks for eight cells - `run_id`, `date`, `feed_id`, `checked_at`, `outcome`, `status`, `items` and `detail` - and no panel draws the address a read asked or what its `robots.txt` said.

They read the same rows and settle them by one rule, so they cannot disagree about what a feed did.

## The broken list needs its denominator

The Voices failure panel names only the feeds that failed. That is the right list and half an answer: four broken feeds out of eight is a collapse, and four out of two hundred is ordinary. So it states the other half in one sentence above the list - how many feeds had no failure, out of how many were read, over how many recorded runs - and names the clean ones behind a disclosure. The rule is `reliability` in `frontend/src/lib/feed-health.ts`. It reads the same `failing` and `preserves` predicates as the streak rule, so the sentence and the labels above cannot disagree about what a failure is or what an ask is.

- **A feed nobody has read is in neither count.** A record of nothing but `skipped` rows is a rest, and a record of nothing but robots answers is a refusal. Neither asked the feed whether it still works, so neither can make it clean or broken. These feeds are named behind their own disclosure.
- **A polite refusal is not a failure.** A source honouring its own `robots.txt` has not broken. It has not delivered either, which is why it is counted into neither side.
- **The word `reliability` is shared with the view's factor and means something else here**: how many feeds did not fail, not how often a feed's reads carried entries. Each panel names what it counts rather than leaning on the shared word.
- **The span is the selected window's packed days**, and the sentence names the run count the record holds rather than claiming every run there has been (Guardrail #12).
- **A shallow record says so.** Under `console.min_attempts_for_rate` runs the sentence prints the same counts and says they are counts, not a rate.

## Design rationale

**States are derived, not stored.** A mutable status per feed is a read-modify-write over the whole history, and two runs racing on it lose rows. Every state in the view is derived from immutable rows, so it can be recomputed and cannot drift. The one permanent state, a retirement, is itself a row.

**The key is the endpoint.** A feed id names a line of curated config, not a URL, so an address that changed and an address that died look the same to a reader keyed on the feed. Backfilling `endpoint_key` from today's `config/sources.json` was refused: the configured URL may have moved since a row was written, so the guess would attribute one address's answers to another.

## See also

- [discovery.md](discovery.md) - the source list this measures, and its curation rules.
- [feed-availability.md](feed-availability.md) - the planner's rest and retirement rules.
- [feed-plan-runner.md](feed-plan-runner.md) - how a planner run applies them.
- [item-health.md](item-health.md) - the item-grain ledger that records planned item outcomes.
- [trust-boundary.md](trust-boundary.md) - what happens to the bytes a healthy feed returns, and why no code reads `robots.txt` now.
- [freshness.md](freshness.md) - the run schedule and what stops an article publishing twice.
- [i-feed.md](i-feed.md) - a proposed earned source model; nothing on this page implements it.
- [../publishing/who-supplied-the-day-and-which-feeds-failed.md](../publishing/who-supplied-the-day-and-which-feeds-failed.md) - the Voices panels that draw these rows.
- [../../concepts/console-design/what-the-quality-and-source-panels-draw.md](../../concepts/console-design/what-the-quality-and-source-panels-draw.md) - how the saved countdown is drawn.
- [../../concepts/config/source-lifecycle.md](../../concepts/config/source-lifecycle.md) - the `collect` settings that tune this view.
- [../../reference/source-yield.md](../../reference/source-yield.md) - the measured yield each source has returned.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - degrade rather than fail, which is why a dead feed never fails a run.
- [../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12 - every read has a fixed-size input.
