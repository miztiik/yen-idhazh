# Config

**Last Updated**: 2026-12-25

Where tunable behaviour lives, and the rule that separates a knob from an identifier. Config-driven with sane defaults is a project principle ([principles.md](principles.md), Guardrail #6): a fresh clone runs on the defaults, and no threshold, cap or source list is hardcoded in code.

This page holds the rules every config file obeys. What one individual knob does is on the page that owns that surface, and the table under [Where a knob is written up](#where-a-knob-is-written-up) routes.

## What `config/` is

`config/` holds **human-edited, schema-validated tunable knobs**. Both sides read it: `backend/` and `services/` at build time, and `frontend/` wherever a published surface needs one. Every config file conforms to a typed schema - a Zod schema under `packages/` or `services/`, or a Pydantic model in `backend/idhazh/contracts/` - before the logic that reads it exists ([../architecture/contracts/schemas.md](../architecture/contracts/schemas.md)). A config file that fails its schema fails the build (`CLAUDE.md` section 1a, which names the one exception).

An authored config file is not a recorded pipeline payload. The
[authored-input update rule](#removing-a-config-field-updates-its-authored-inputs)
explains what changes together when a setting is removed.

### The file names every knob it owns, and a default is a floor rather than a hiding place

**`config/` is the one source: the committed file names every knob it owns, at the value in force.** A default in the model keeps a fresh clone running and nothing more. It does not tell the person reading `config/` that the knob exists, and a knob nobody can see is a knob nobody tunes - which is the same failure as [a knob nothing reads](#a-knob-nothing-reads-is-deleted), arriving from the other direction.

Measured 2026-09-17, before the rule was enforced: `idhazh.json` did not name **18** of the leaves it owns and `appearance.json` **2**, while the other four config files named all of theirs. Among the missing were a summarize setting since retired and a default that three entries of a since-deleted list omitted - a default nested inside a list entry, which is the shape that hides best and the reason the check reads leaf paths rather than top-level keys.

**Owns, not declares, and the difference is load-bearing.** Three blocks sit on two models, and only one file is their source: `appearance.json` owns everything the published surface draws, while `idhazh.json` keeps `ui`, `console` and `assist` as the read-side migration's middle layer. Filling those legacy blocks out to their model would give one knob two answers in two files - the frontend merges the appearance block over the legacy one, so the loser is edited and nothing happens. `CONFIG_NOT_OWNED` names each side's exclusions, derived from the `MOVED_BLOCKS` and `PIPELINE_OWNED` facts that already governed it.

**One knob is absent on purpose.** `summarizer_reasoning` is the digest's optional thinking setting, and the committed `idhazh.json` leaves it out because absent is the value that lets every preset keep its own choice: a trial that names another preset moves only `models_file`, so a committed setting would decide for presets it was never written for. The model's dump leaves an unset key out, so the check below does not ask for it ([the setting](config/model-file.md#the-digests-setting-is-optional)).

`test_the_config_file_names_every_knob_it_owns` holds every file in `CONFIG_FILES` to this. The fix when it fails is never a hand edit: regenerate through the model, then put back what another file owns.

**What this costs, stated rather than implied.** `idhazh.json` grew from 9,499 to 10,133 bytes and `appearance.json` from 2,856 to 2,911. A reader now scrolls past knobs nobody has moved off their default. That is the price of the alternative being a control surface you can only discover by reading code.

## Where a knob is written up

Each page answers one question. Arrive at the one holding your question and stop.

| Page | The question it answers |
| --- | --- |
| this one | What is a knob, what is not one, and what happens to one nothing reads |
| [config/model-file.md](config/model-file.md) | Which model runs, and what runtime settings and turn markers are declared for those exact bytes |
| [config/content-similarity-judge.md](config/content-similarity-judge.md) | Which settings bound the story judge's request and optional explanation |
| [config/appearance.md](config/appearance.md) | What a reader's page and an operator's console are drawn from, and which file owns a key two files name |
| [config/summary-length.md](config/summary-length.md) | How much of an article is read, whether it is summarized, and what a digest summary needs to publish |
| [config/source-lifecycle.md](config/source-lifecycle.md) | Which settings rest, retire or keep out a feed, and what the `collect` settings that remain tune |
| [config/run-limits.md](config/run-limits.md) | Whether a number is a guard, an alarm or a limit - the run shape, the job bounds and the page ceilings |
| [config/retention-ages.md](config/retention-ages.md) | Which instruments run, and how long what they write is kept |
| [config/idhazh-gardener.md](config/idhazh-gardener.md) | What the gardener may delete and rewrite, how each of its tasks is declared, and what the loader refuses |

**No individual knob is described on this page.** A knob written up here is the first line of the page this split removed.

## What belongs in a knob

The test is simple: **would a reasonable operator ever want a different value without changing behaviour that is a fact rather than a preference?**

Knobs, by the surface they tune:

- **Sources** - which feeds or listings are consulted, and the filters a candidate link must survive ([config/source-lifecycle.md](config/source-lifecycle.md)).
- **Extraction** - the truncation cap, the retry budget, backoff, what counts as an oversized body, shape-signal thresholds, shape enforcement switches, and paywall fallback markers ([config/summary-length.md](config/summary-length.md)).
- **Text analysis** - the address, language and per-call deadline of the local service that names an article's people and places, and `elements.label_kinds`, which says what each of its labels becomes in the element table. The address is refused unless it names this machine, so article text goes only where the digest job started a service (`CLAUDE.md` Guardrail #11).
- **Model** - which model reference and quantisation, the context size, thread count, and the sampling parameters that pin determinism, and optionally whether the digest's model thinks ([config/model-file.md](config/model-file.md)).
- **Summarize** - the quotation cap the prompt states and the picture-plan flag ([config/summary-length.md](config/summary-length.md)). Nothing here asks the model for a length.
- **Evaluation** - the confidence band thresholds, the copy reject ceiling, the faithfulness window and its overlap, and the spot-check sample size ([evaluation.md](evaluation.md)).
- **Run shape** - the safety ceiling, the batch size, per-job timeouts, and concurrency ([pipeline-loop.md](pipeline-loop.md)). Every knob here is the digest pipeline's; the judging night's own clock is in `config/llm_council.json` ([config/run-limits.md](config/run-limits.md)).
- **Push retries** - the deadlines, wait steps and least time to check a push, in `config/push-retry.json` ([../architecture/publishing/committing.md](../architecture/publishing/committing.md#the-deadline-bounds-retries)).
- **Council** - `config/llm_council.json` holds the clocks, width, repair window and `judge_names` for one judging night. The ordered judge list may be empty: every council step still runs and judges nothing. [The council's settings and registration rule](../architecture/publishing/llm-council.md#the-tenant-list-and-the-judge-in-it).
- **Story clusters** - the recipe selected by `config/cluster-stories/settings.json` sets the merge floor, member and title checks, cross-day window, expiry and encoder preset. The [membership rule](../architecture/publishing/autotune-content-similarity.md#the-score-and-the-figure-veto) distinguishes those settings from the Judge's sampling thresholds.
- **Retention** - the image age window, the dry-run switch, the deletion fuse, the published-site alarm point and the published-site cap ([../architecture/publishing/layout.md](../architecture/publishing/layout.md)). `retention.site_budget_mb` and `retention.pages_hard_cap_mb` are read by the built-site check (`tools/check-publication`), which runs after the site is built and measures the built bundle - never the committed payload tree, which is a different tree eighteen times smaller. The alarm point warns; the cap fails the job ([config/run-limits.md](config/run-limits.md)).
- **Drift** - the window and per-domain sample floors and the length/copying
 alert thresholds. The workflow owns the schedule and its date-window inputs
 ([evaluation.md](evaluation.md#comparable-domain-samples)).
- **Logging** - the level, plus one flag per kind of record the pipeline builds about itself ([telemetry.md](telemetry.md)). The two are unrelated: the flags decide which records exist, the level decides how loud the logger that prints them is.
- **Observability** - which instruments run, how often the scorer runs, and how long a ledger stays at full grain ([config/retention-ages.md](config/retention-ages.md)).
- **Gardener** - how many shards a wake splits into and how many times a shard may push, in `config/gardener/config/idhazh_gardener.json`, and one declaration per task under `config/gardener/` ([config/idhazh-gardener.md](config/idhazh-gardener.md)).
- **Console** - the telemetry viewport's default window, today anchor, pan step,
 zoom factor, minimum denominator for rate bars, and chart height ([config/appearance.md](config/appearance.md)).

These are the *surfaces*, not a field list. The pipeline's field-level truth is the `AppConfig` model. Standalone utilities read their own authored config by name and refuse missing keys. Read the owning reader rather than restating the fields here, because a list copied into prose is a list that goes stale.

A probe validates only the configuration it measures. The
[definition budget probe](../reference/pipeline-cost.md#token-budgets)
reads the taxonomy without loading source references or collection floors. No active
labels means no reading. Derived per-entry counts retain the full quotient;
rounding belongs to the printed display, not the calculation.

The knobs are spread across files rather than one, along the line of who edits them and how often: `config/idhazh.json` for pipeline behaviour, `config/models/<name>.json` for everything that is a fact about one set of weights, `config/appearance.json` for everything the published surface is drawn from, and `config/taxonomy.json`, `config/sources.json` and `config/watchlist.json` for the source model ([../architecture/sources/discovery.md](../architecture/sources/discovery.md)). Curating a feed list and tuning a threshold are different activities with different review cadences, and putting them in one file means every feed addition touches the file that also holds the decoding parameters.

**Three of those files are lists rather than settings, and they are written one record a line.** `config/sources.json` holds a feed per line, `config/taxonomy.json` a word per line and `config/watchlist.json` an entity per line, keys sorted, every field spelled out even at its default. Adding a feed is one line; changing a tier is a one-line diff; adding a keyword to a lens moves that lens and nothing else. A test holds the layout still, because nothing else can - every layout parses to the same payload, so a record hand-indented across ten lines is invisible to the schema and to every reader. See [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md).

Every knob ships a sane default. The one exception is the model references, and why they have none is [config/model-file.md](config/model-file.md#the-model-references-are-the-only-values-in-config-with-no-default).

## What is NOT a knob

Not everything variable is tunable. Two categories stay out of `config/`:

- **Facts, not preferences.** The runner's core count, the 6 h job cap and the 10 GB cache allowance are properties of the platform (Guardrail #2). Making them configurable would imply they can be chosen.
- **Identifiers.** Stage names, event names, visual kinds and score-band names are schema-validated enums defined in the contracts. Code references them; they never change to match a label. Which word a new key takes is [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md).

The distinction matters because a value in `config/` reads as an invitation to change it.

A third category is in `config/`, is a knob, and is still not there to be tuned: a guard, an alarm or a limit. What separates those three, and why the name has to say which it is, is [config/run-limits.md](config/run-limits.md).

## A knob nothing reads is deleted

A knob that no code path reads is worse than clutter. It reads as a control, so the next person to open the file sizes the system by what the knobs claim - and eventually somebody changes one and waits for an effect that never arrives.

Two were removed this way, each describing a mechanism that does not exist:

- A per-feed `weight` on a salience feed. An aggregator has no subject taxonomy to be graded on, so there was nothing for a per-feed weight to express, and what a vote was worth was one number for every aggregator rather than one per feed. That number, `collect.front_page_bonus`, was itself removed under the retirement condition it shipped with ([../architecture/sources/discovery.md](../architecture/sources/discovery.md#a-speculative-term-ships-with-the-condition-that-retires-it)), and no run reads an aggregator feed now, so no vote is cast. **The feed weight on ordinary sources is untouched and load-bearing** - the planner multiplies it by `curate_articles.source_authority_weight` ([../architecture/sources/feed-ingest-policies.md](../architecture/sources/feed-ingest-policies.md#global-controls-and-evidence)).
- `Sources.live_feeds_for`, a method with no caller that also disagreed with the code doing the job: it honoured `retired_on` and ignored `status`, so it would have read a draft feed. One concept, one home.

### The other failure: a vocabulary with no way to be applied

A knob nothing reads has a mirror image, and it is harder to see. `taxonomy.json` declared four lenses and nine event types from the first commit, and every one of them carried an `id`, a `display_name` and **no way to say what assigns it**. So nothing ever did: measured 2026-08-26, 0 of 2,121 committed items carried a lens or an event. The file read as a working vocabulary and was a list of labels.

The fix, on 2026-08-26, was a `keywords` list on each lens and each event, holding the curated terms that assign it ([../architecture/sources/discovery.md](../architecture/sources/discovery.md) owns the rule and its measured coverage). Two things about that field are deliberate:

- **It is a config field and not a code constant** (Guardrail #6), because it is a curated artifact that gets tuned. The first draft over-tagged: bare `research` and `study` put the `research` event on 34.7 percent of real articles, which is not a filter. Tuning it must not be a code change.
- **An empty list is legal and assigns nothing.** That is what makes the field additive - a taxonomy written before it still validates - and it is also exactly the silence that let the vocabulary ship unwired for five days. A test now asserts every committed lens and event carries terms, so the empty state cannot come back unnoticed.

The lesson generalises past this file: **a config entry that declares a thing must also declare how the thing is decided, or it is decoration.** An id and a display name describe a label. They never describe a rule.

The same day found the third shape of the same failure, and it is the worst of them: **a knob that is read, but always against an empty input.** A watchlist score bonus was read on every planned item and added only when the story named a watched entity, and it could never fire, because the caller matched against an empty set of names. Nothing here was dead code and nothing was unread config, and the term still never moved a number. A test asserting "the bonus lifts the score" passed the whole time, because the test supplied the flag itself. The check that would have caught it pins each term's **size** against its knob rather than only its direction.

### Removing a config field updates its authored inputs

Repository-authored configuration does not need a persisted-payload version,
changelog or read-side migration (`CLAUDE.md` section 10).

Remove the key from its declaration and named authored inputs in the same
commit. A strict schema still refuses a stale key by name. When a fixture
preserves an older guarantee, keep the fields that provide that evidence;
unrelated settings can follow the current config reader.

## Judge config files carry a revision date

A config file that a judge reads on its nightly run carries `version`: the UTC date (`YYYY-MM-DD`, never an integer) of the last edit that changed one of its values. Whoever changes a value bumps `version` in the same commit. Nothing checks that the bump happened, so the diff of every value change should show it. Two files carry it: `config/judges/content-similarity-judge.json`, the draw and threshold settings, and `config/judges/content-similarity-canaries.json`, the known-answer pairs the judge checks itself against ([what a pair is](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#the-known-answer-pairs)). In the pairs file a value is any summary, label, expected answer or pair, so a pair changes by a reviewed edit that bumps `version`, and nothing refreshes it from the published days. No other config file carries a revision date yet, and the offline evaluation settings file beside them has none because no night reads it.

[`prepare-similarity.ts`](../../services/content-similarity-judge/src/prepare-similarity.ts) and [`settle-similarity.ts`](../../services/content-similarity-judge/src/settle-similarity.ts) in `services/content-similarity-judge` record the date of each judge-owned file a night read as one line of ASCII JSON keyed by the file's path under `config/`: `{"judges/content-similarity-canaries.json":"YYYY-MM-DD","judges/content-similarity-judge.json":"YYYY-MM-DD"}`. A new judge-owned file adds a key to that text and never a column to the records that carry it. The loader of each file refuses a `version` that is missing, is not a real calendar date, or is later than today's date in UTC, which is how a local date that is already tomorrow in UTC reads, so write the UTC date.

It is a revision date and not a schema version, so it needs no changelog and no read-side migration (the [authored-input rule](#removing-a-config-field-updates-its-authored-inputs)); a file's shape still changes together with its model. The reasons for a date and for one text are under [Design rationale](#design-rationale).

## Build-time config versus shipped config

Most knobs are read only by the producer and never reach a reader: source lists, model references, batch sizes, timeouts, retry budgets. Shipping those into the published bundle would be dead bytes and a muddled surface.

A knob is shipped **only** when a published surface genuinely needs it - for example, how the dashboard buckets the ledger it renders. When that happens the value is *imported into the bundle at build time*, never fetched at read time: it is tiny, it is needed before the first paint, and fetching it would put a round trip on the critical path for something that cannot change between builds.

The exception is `config/ledgers.json`. It is a registry, not a knob: a list of
ledger families and ledgers that the Data explorer page refreshes and compares with
the site's published list. The build copies it verbatim to the site at the same
path, and the page fetches it when the operator opens that page. That makes the
refresh a real read of the site's declaration rather than a rebuild-time
constant.

## Design rationale

**No watchlist entry limit.** `collect.watchlist_max_entities` was removed: only a
test read it, and no runtime consumer limited the registry. The list grows through
entries a person authors in `config/watchlist.json`, without a separate count
setting. Entity kinds, alias matching, retired-entry exclusion and identity
validation stay unchanged. The pre-yearly-retention config fixture loses only this
unrelated setting; its recorded retention declarations and legacy source weights
stay intact.

Keeping tunables in schema-validated files rather than in code exists so that tuning the system never requires reading it, and so that a change of threshold is a reviewable one-line diff with a date on it rather than an archaeological dig. Validating config and changing its declaration and authored inputs together stops a silently-renamed key from failing a run at 6 a.m. on a Sunday. Authority: Fowler ([../../.github/agents/fowler.agent.md](../../.github/agents/fowler.agent.md)).

Excluding the runner's ceilings is the less obvious half. They look exactly like knobs and are not: a configurable job timeout invites someone to raise it rather than fix the batch size, which is precisely the reasoning Guardrail #2 exists to prevent. Authority: Carmack.

**This page became an index on 2026-09-23, and six pages came off it.** It answered at least six questions at about 33,300 tokens, which made it the heaviest page the routing table could send an agent to. One section titled for a frame width had grown to hold the model references, the extraction signals, the summary ladder and the source filters, so a reader could not act on the frame width without reading past four unrelated answers - the split test failing in the open ([../reference/documentation-structure.md](../reference/documentation-structure.md)). The stem keeps the rules every config file obeys and the routing table; each child keeps one question. The cost is real and is the usual one: a knob whose page nobody can guess now costs a table lookup, where before it cost a long scroll. Authority: Fowler.

**A revision date in the file, and one JSON text of dates.** A night's records have to say which tuning produced them. The `version` in `config/idhazh.json` cannot, because it moves only when that file's shape changes and a changed value leaves it as it was. A column for each judge-owned file would change the records' contract every time a file is added, so the dates travel as one text keyed by path, and a reader parses that text to see one. The cost of the rule is that the bump is a human step nothing enforces.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Fetch `config/*.json` from the published site at read time | A round trip on the critical path for about a kilobyte, plus a request that can fail, to load something that never changes between builds. | Carmack |
| Copy config into the published directory at build time | Two copies of one file, free to drift, with nothing gating them. | Fowler |
| Environment variables for pipeline tunables | Invisible in review, unversioned, and undiffable. A knob nobody can see the history of is a knob nobody can trust. | Fowler |
| Put the runner's ceilings in config | They are platform facts, not preferences, and making them editable invites raising the budget instead of simplifying the feature. | Carmack |
| Keeping a dead knob "in case it is wanted later" | It reads as a control. The next person sizes the system by what the knobs claim, and one of them is a lie. | Fowler |
| One page per config file, rather than per question | `config/idhazh.json` holds the run shape, the extraction signals, the summary ladder, the source filters and the ledger ages. A reader arrives holding one of those and never holding a filename. | Fowler |
| Leaving the page whole and cutting only its longest section | The length was the symptom. Six questions on one page means only the section order says which statement governs, and a reader arriving by search never sees the order. | Fowler |

## See also

- [config/model-file.md](config/model-file.md) - which model runs, and what is declared for those weights.
- [config/appearance.md](config/appearance.md) - what the reader's page and the operator's console are drawn from.
- [config/summary-length.md](config/summary-length.md) - what gets summarized, and why no length is asked.
- [config/source-lifecycle.md](config/source-lifecycle.md) - when a feed is rested, retired, or kept out.
- [config/run-limits.md](config/run-limits.md) - guards, alarms and limits, and the run shape.
- [config/retention-ages.md](config/retention-ages.md) - which instruments run, and how long a record is kept.
- [principles.md](principles.md) - config-driven with sane defaults.
- [pipeline-loop.md](pipeline-loop.md) - the stages these knobs tune.
- [telemetry.md](telemetry.md) - the logging knobs, which are the one surface still written up here.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - the schema every config file conforms to, and which word a new key takes.
- [../reference/documentation-structure.md](../reference/documentation-structure.md) - the split test this page was cut by.
