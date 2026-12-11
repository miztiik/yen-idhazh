# Guards, alarms and limits

**Last Updated**: 2026-12-11

Some numbers in `config/` are not there to be tuned. They are there to stop a
bug running for six hours, to say out loud that something has changed, or to
refuse a build that cannot be published at all. A guard, an alarm and a limit
look identical in JSON, so this page is where each one says which it is, who
reads it, and what happens when it is crossed. What a knob is, and what is not
one, is [../config.md](../config.md).

## The run shape, and who reads each number

The feed planner decides how many workers a digest run dispatches. Without an
operator choice it derives the count from the articles it selected, from
`partition.shard_size` and `partition.max_shards` in
`config/feed-ingest-plan.json`
([partitioning](../../architecture/sources/feed-partitioning.md#allocation-and-persistence));
a manual dispatch keeps the operator's `shards` choice, from 1 to 8. The worker
matrix and its concurrency cap both read the count the planner outputs.
A config that still spells `run.shard_size` or `run.max_parallel` fails by name:
they are `partition.shard_size` and `partition.max_shards` in
`config/feed-ingest-plan.json`. A configuration dated before 2026-12-11 has them
discarded on read.

The `work` job reads its own timeout from `run.shard_timeout_minutes` from
2026-08-27. That knob had no reader while the workflow set the job to 330
minutes, so config said 150 and production ran 330.

Treating a worker as five items is still false, and for the opposite reason:
`partition.shard_size` decides how few workers a small day is worth, and a full day at the
item ceiling gives a worker 10 across eight workers. A model adoption measures
the actual worker population and its own worst worker. It does not divide by
five, and it does not assume this bound already fits it
([../../reference/pipeline-cost.md](../../reference/pipeline-cost.md#what-a-work-shard-costs)).

## Why the council's runner numbers are a block of their own

The judging shard's bound and its fan-out width are the venue's: they price a runner, a checkout, an install and a weights cache restore, none of which a judge can see. So they sit in the council's own block, and neither in the digest pipeline's block nor inside one judge's.

The width is the one that would bite if it lived with a judge. A workflow that sized its own matrix by reading a judge's config path would lose its planning job before it planned anything in a repository with no judge configured, and the bound would go with it, leaving a shard to run to GitHub's 6 h job ceiling with nothing written. A council that cannot be configured without a judge present is a council that depends on one.

**The judge's whole block is optional for the same reason, and that is what makes the rule checkable.** A block built by a default factory cannot say "no judge is configured": absent and present-at-defaults read the same afterwards, so the condition could be asserted and never tested. With the block optional the absence survives validation, and the check that a day of judging fits its bound runs per tenant - only while that tenant's block is there.

What stayed with the work shard: `run.shard_timeout_minutes` and `run.shard_wrap_up_minutes` are the work shard's, a different stage with a different preamble, and `flush_every_pairs` is denominated in pairs, a unit only the content-similarity judge has.

**The council's settings and `judge_names` share `config/llm_council.json`.** Registration is a config edit, not a code change, and an empty list stays legal. [The council owns that rule](../../architecture/publishing/llm-council.md#the-tenant-list-and-the-judge-in-it).

**And `shard_preamble_minutes` exists because the job's clock and the process's clock are not the same clock.** The platform starts counting at provisioning; the judging process starts after a checkout, a weights cache restore, a checksum verify and a health poll. Subtracting only the wrap-up reserve put the in-process deadline **after** GitHub's own kill whenever the model was slow to load - so on the one night the reserve was for, it protected nothing. The default of 13 minutes is one minute above the worst case those four steps have been measured at, which is 12.1 minutes. Raising the bound instead was refused: how long a unit may occupy a runner is the venue's policy against the platform ceiling and the nightly schedule, and no council number is derived from any judge's throughput. Maintainer ruling, 2026-09-21.

## A guard is not a limit, and its name has to say so

A guard, an alarm and a limit look identical in JSON, so the name and the comment carry the whole difference:

- `run.safety_ceiling_per_run` is a **per-run safety ceiling**, configured in
  [`config/idhazh.json`](../../../config/idhazh.json). `items_planned` has
  matched the configured ceiling on every run since 2026-08-25, so supply
  overtook the original crash guard and it now bounds the size of a run.
  Maintainer decision, 2026-09-05: lower the ceiling so a run gives up items
  less likely to be worth reading, such as a second copy of a story already
  chosen or an item from a feed publishing badly - see
  [../../architecture/sources/discovery.md](../../architecture/sources/discovery.md).
  Which items are dropped is an editorial call and not an arbitrary cut: a
  duplicate goes before a desk's only story. Lowering the ceiling also shrinks
  the worst case every downstream bound is checked against - a smaller run is
  a smaller worst shard - see [Design rationale](#design-rationale).
- **the summarize entry carries no decode cap, and that is a decision rather than an omission.** It held two until 2026-09-21 - `max_answer_tokens` at 900 and `max_think_tokens` at null - and each sent a number where llama-server's own default is already unbounded by anything but the window, on a server started with no prediction flag. The answer cap guarded the single call `validate` sends and never reached the call a day actually makes. That call has a budget of its own: it runs to the model file's response limit, `sampling.max_tokens`, 8,192 in every committed model file. The thinking cap is the worked example of this section failing the other way: 256 was never read off any of these weights, it sat below every published thinking budget we could find, and it landed in the band where a thought is **cut rather than finished**, which scores worse than no thought at the same budget ([arxiv 2504.09858](https://arxiv.org/abs/2504.09858)). Maintainer ruling, 2026-09-17, made it null; on 2026-09-21 both fields went. What bounds a decode now already existed and already fails loudly per item: `request_timeout_minutes` lands `model_timed_out`, and the window with no context shift lands `context_exceeded`. A config still spelling either name, or the older `max_output_tokens`, is refused by name.
- `models.summarizer.request_timeout_minutes` is a **per-request guard**. It limits one summarizer POST, not the shard. It sits beside the sampling block rather than inside it, because it is how long the client waits and never goes on the wire - a key inside that block is splatted into the request body. It protects the day from one model request that accepts a connection and never replies: that item records `model_timed_out`, and the worker continues. Size it from current slowest-host item measurements in [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md). `run.shard_timeout_minutes` stays the outer bound for the whole shard.
- `run.shard_timeout_minutes` is a **job backstop**, and it is the outer
  bound the previous line hands off to. Its current value is in
  [`config/idhazh.json`](../../../config/idhazh.json). It is not a budget: the
  stage has no clock of its own, and a worker killed here uploads nothing, so
  the run loses every item that worker held rather than the tail it could not
  reach. It is sized from the worst measured shard on the active model and
  slowest runner CPU family, not the median; the methodology lives in
  [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md#what-a-work-shard-costs).
  A worker that runs long is answered by lowering
  `run.safety_ceiling_per_run`, never by raising this past the platform ceiling (Guardrail #2).
- `collect.settled_failure_codes` is a **memory**, not a guard. The committed list names every failure code the planner can act on, including capacity and infrastructure failures. Removing a code permits its retry; an empty list disables this exclusion. The [same-day failure rule](../../architecture/sources/freshness.md#a-failed-article-is-not-retried-on-the-same-utc-day) owns the window and excluded vocabulary.
- `run.visual_planner_budget_minutes` (40) was a **stage budget** and is gone. It said how long the separate visual planner stage could spend before it stopped asking the model and left the rest of the day undecided, sized *below* the `visuals` job's 50-minute timeout because a job killed at its timeout skips its upload step and loses every decision it had already made. Plan 11 row #6 retired the stage, the job and the knob on 2026-09-13: a picture is now decided inside the shard that read the article, so the only clock over it is `run.shard_timeout_minutes` ([../../architecture/publishing/visuals.md](../../architecture/publishing/visuals.md)).
- `retention.site_budget_mb` (800) is an **alarm**: it logs the remaining headroom, fails no build and deletes nothing. Its 224 MiB margin below the platform cap gives time to respond. The planning target is 14 published days of warning, a maintenance allowance rather than a measured quantity. Check that margin against current built-site growth before claiming how many days it buys ([../../reference/site-weight.md](../../reference/site-weight.md#warning-and-hard-cap)). Deletion is governed separately by the [retention policy](../../architecture/publishing/retention.md).
- `retention.pages_hard_cap_mb` (1024) is a **limit**, and the only one here that can be tightened and never loosened. Above it `idhazh site-weight` fails the job, because past it the bytes cannot be published at all. It was a `Final` in `backend/idhazh/retention.py` until 2026-09-06 - not editable, and so not readable out of config either, which meant the one number that stops a deploy could not be tightened without a source edit. It is now bounded `le=1024` in the schema: a config naming a smaller cap loads, and one naming a larger cap fails validation with a message naming the bound. That is Guardrail #2's "the budget is the platform, not a preference" held by the schema rather than by trusting nobody to edit a constant. Lowering it is the whole use - it buys an earlier and louder failure while there is still headroom to act in - and no value buys more room, because the 1 GB is GitHub's and not ours. It stays a separate number from the alarm above it: one reports and one stops, and a single number cannot do both jobs ([../../architecture/publishing/layout.md](../../architecture/publishing/layout.md)).
- `page_weight.ceilings_bytes` names `/404`. It says how heavy a named prerendered page may be on the wire, gzipped, and `frontend/scripts/bundle-gate.mjs` fails the build above it. The unit is `gzip -5` and was `gzip -9` until that day, because `-9` is a level no origin serves - measured then, the live Pages origin served `/console/` in 46,917 bytes against 46,787 at `-5` and 45,077 at `-9`. The object is the single source: the `PageWeightConfig` default in the contract is empty, so a number lives here and nowhere else (Guardrail #6). **A route may be named only if its weight does not move when a run publishes.** `/404` passes - it moves when a person edits source. `/archive/`, `/console/`, `/console/model/` and `/console/machine/` were named until 2026-09-10 and were deleted, because they grow when the pipeline appends a day: the gate fired on ordinary publishing, and the only way past a firing was a bigger number - `/archive/` was raised twice in one day on 2026-08-26 and then removed. **The same numbers failed the other way at the same time**: `/console/` sat at 7.2 times the page it bounded for four days with the build green, because nothing fails when one drifts loose. Setting them all to twice the page, earlier on 2026-09-10, was the same instrument pointed further away and lasted one commit. What they were a proxy for is now asserted directly and with no size number in it: `frontend/scripts/bundle-gate.mjs` fails when a non-home document carries the `introduced_by_run:` day-item marker, and rejects dated documents. This catches the one regression this surface has ever had - a layout inlining a day, 313,300 gzipped bytes on 2026-08-26. A page that renders a day never took a number at all, for the neighbouring reason: the only way under one is to publish fewer items ([../../architecture/publishing/layout.md](../../architecture/publishing/layout.md)).
- `page_weight.payload_ceilings_bytes` bounds named browser files rather than pages. A key is a build-relative POSIX path: a file key bounds that file and a key ending in `/` bounds each file under it. A key matching nothing fails the gate, except a native ledger index with no packed files yet, which is reported as not weighed. The retired `telemetry/` key is gone. `console/band.json` retains its existing 2,000-byte ceiling; the band no longer carries `months`. Each `state/compact/<ledger>/index/` key still follows that ledger's compaction window, and `config/ledgers.json` retains its own registry-file ceiling. The data files those indexes name take no key.
- `page_weight.cold_console_load_bytes` retains the existing design bound. The gate sums only active non-native payload keys, multiplying a directory key by the calendar months the configured window can touch. Native `state/` keys and `config/ledgers.json` stay outside that sum. Retiring telemetry removes its term, not the ceiling or any native index bound. No new size study or tuned number is part of this retirement. The native four-hop check holds independent request branches without restoring a cross-route browser matrix.

**One question decides whether a knob may be a number at all**, and it is Guardrail #12's test with one noun changed: *does this number have to move when nobody wrote any code, because a run appended more?* Yes means it is a threshold standing in for a property nobody stated, and it will fail in two directions that are both green - too tight it fires on ordinary work and the cheapest answer is to raise it, too loose it fires on nothing and nothing says so. Find the property and assert that instead. No means it is a design statement and it is welcome: the four-hop cold-load ceiling is such a statement, because widening a configured window can add requests, not because we publish. **And where a number must exist, put the direction it may not move into the type.** `retention.pages_hard_cap_mb` is bounded `le=1024` in the schema, so no value anybody writes buys more room and the loose failure is unrepresentable rather than merely unlikely. Maintainer ruling, 2026-09-10; the numbers it deleted, and what replaced them, are on the three bullets above.

A guard set near the working range is the worst of both. It fires on good runs, gets raised to stop the noise, and stops guarding anything. That is the failure the token cap actually had.

## Design rationale

**Shard fan-out (`partition.max_shards`) is the scaling lever for wall clock.**
Each shard runs on its own runner with its own CPUs and RAM, so widening
`partition.max_shards` shrinks the largest shard proportionally at the cost of
additional runner setup and model cache restores. The digest workflow dispatches
at most eight workers.

**`run.safety_ceiling_per_run` and `run.shard_timeout_minutes` are sized
together from live worst-shard readings, never from a retired model's
arithmetic.** When changing models, quantisations or prompt structure, measure
the actual slowest-CPU shard population in `item-health` and `task-performance`
rather than projecting from another model's throughput
([../../reference/pipeline-cost.md](../../reference/pipeline-cost.md#what-a-work-shard-costs)).
If a shard approaches `run.shard_timeout_minutes`, lower
`run.safety_ceiling_per_run` or widen `partition.max_shards` rather than pushing a
job timeout toward the 6-hour platform limit.

## Chart evidence bounds

`visuals.evidence_max_chars` defaults to 3,200 characters for the complete
rendered evidence block, including IDs and framing.
`visuals.evidence_max_readings` defaults to 24 combined quantity and date
occurrences. These bound repeated source input, not article length or the
model's output. Passages are whole verified sentences selected in source order.
A passage exceeding either limit is omitted rather than losing its qualifiers.
The existing combined-request window check still applies; too little evidence
or insufficient room selects summary-only without a retry or larger window.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| A daily item cap as the run-shape knob | It decides how many good articles a day may have before knowing what the day contains. The safety ceiling catches the failure a cap was accidentally also catching. | Reader |
| Using a role-level token budget as the summary length control | A length set by a token budget fails as a malformed object rather than as a long summary, so the error names the decoder instead of the prompt. The role's two budgets were retired on 2026-09-21 for a related reason: neither bounded anything the window and the timeout did not. | Andre |
| Raising the `work` job's `timeout-minutes` so a bigger item ceiling fits | The budget is the platform, not a preference (Guardrail #2). The ceiling is the knob; the timeout is not. Since 2026-08-27 there is no `timeout-minutes` to raise - the job reads `run.shard_timeout_minutes`, and raising that needs a measured worker that does not fit. | Carmack |
| Leaving the work fan-out a fixed four | It made the shard-size knob read as configuration and behave as decoration, and it paid the weights restore four times on a day that needed one worker. | Fowler |
| Deleting `run.shard_timeout_minutes` because nothing read it | It is the one number a model adoption sizes a worker against, so the fix was a reader, not a funeral. The knob-nothing-reads rule on [../config.md](../config.md#a-knob-nothing-reads-is-deleted) deletes a knob that describes a mechanism which does not exist; this one described a mechanism that did exist and was hardcoded somewhere else. | Fowler |
| Raising `run.shard_timeout_minutes` to 330 so config matched the workflow | The same defect facing the other way. 330 was not measured either, it is more than half the six-hour platform maximum, and it is longer than the gap between two scheduled runs. | Carmack |
| Page ceilings anywhere but `config/` | A ceiling is a limit a person chose and raises on purpose, which is what `config/` is for. The one alternative that existed - `frontend/bundle-baseline.json`, beside the recorded JavaScript weights - was deleted with that file on 2026-08-30. | Fowler |
| Comparing a second build against a second public tree, instead of a ceiling | Nobody costed it, and it doubles the prerender on every pull request. The marker count already answers the same question for a fraction of the work. | Carmack |
| A ceiling on the day pages too | A day page weighs what the day published, so the number would cap the news rather than catch a regression. | Reader |

## See also

- [../config.md](../config.md) - what a knob is, and what is not one.
- [../pipeline-loop.md](../pipeline-loop.md) - the stages these bounds sit over.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - what a work shard has actually cost, which is what sizes these numbers.
- [../../reference/site-weight.md](../../reference/site-weight.md) - where the published-site alarm fires and what it buys.
- [../../reference/github-actions.md](../../reference/github-actions.md) - the workflows that read these numbers.
- [../../architecture/publishing/layout.md](../../architecture/publishing/layout.md) - what the site cap and the page ceilings are defending.
