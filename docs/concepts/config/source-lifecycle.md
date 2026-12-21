# When a feed is rested, retired, or kept out

**Last Updated**: 2026-12-13

Which settings decide when a feed is rested, retired or kept out of the candidate pool, and what the `collect` settings that remain tune now. What a knob is, and what is not one, is [../config.md](../config.md).

## The planner decides, by its own settings

The TypeScript planner rests and retires feeds by the `availability` block of `config/feed-ingest-plan.json`, which [feed-availability.md](../../architecture/sources/feed-availability.md) owns. It keeps an address out of the candidate pool by `harvest.url_exclusions` in the same file ([below](#an-address-may-be-kept-out-before-anything-is-fetched)). No run rests, retires or skips a feed by a `collect` setting. A source itself is retired only by a person, who moves its feed from `feeds` to `retired` in `config/sources.json`.

## The `collect` settings that remain

These settings stay in `config/idhazh.json`. They tune what the saved source-health view reports from earlier runs' rows ([../../architecture/sources/health.md](../../architecture/sources/health.md)). They are a curator's controls over that report, and none changes which sources a run reads.

| Knob | Default | What it tunes |
| --- | --- | --- |
| `availability_strikes_before_rest` | 5 | How many consecutive failed reads make a saved feed read as resting, and how many `skipped` rows end that rest. The view and the console band read it. |
| `source_yield_min_complete_days` | 30 | Complete days of item-health evidence the view needs before it prints a yield as a rate, and how many recorded days of item-health it reads. |
| `source_yield_alarm_point` | 0.5 | The yield under which the view counts a day as under the mark and a source as below the bar. |
| `source_yield_alarm_min_decisions` | 30 | Addresses a source must have decided before the view judges its yield. |
| `source_quality_dwell_days` | 14 | Running days under the mark the countdown counts, and how many days its strip draws. |
| `source_quality_auto_retire` | `false` | Published as `auto_retire`. It changes only whether the Voices panel adds a sentence saying the run did not retire sources on yield. Nothing files a retirement either way. |

`reliability_window_days` (30) and `reliability_floor` (0.5) bound the reliability the view publishes. The planner also reads these two keys for its own reliability ([feed-ingest-policies.md](../../architecture/sources/feed-ingest-policies.md#global-controls-and-evidence)).

A `collect` block that still spells a setting only the former Python plan stage read is refused by name. The message names the knob, or the key in `config/feed-ingest-plan.json`, that answers the same question, or says the setting is gone when what it tuned is gone. A configuration dated before 2026-12-13 has those settings discarded on read. A config that still spells `quarantine_after_failures` is refused with a message naming `availability_strikes_before_rest`.

**One number starts a rest and the same number ends it.** `discover.resting` takes `availability_strikes_before_rest` once and spends it twice: how many strikes start a rest, and how many skipped rows end it. There is one question here - how much evidence is enough - and a second number would be a second answer to it.

**`source_yield_min_complete_days` is a floor on making a judgement, not a threshold on yield.** Below it any yield number is an estimate rather than a measurement (Guardrail #10), and no source may be demoted on one. It is also the span the view's publishing record reads, because how far back to look and how much is enough are one question, and a second knob would be a second answer to it. What the window is for is [../../architecture/sources/health.md](../../architecture/sources/health.md#the-publishing-record-counts-addresses-not-rows).

**The two alarm knobs are a third question, and they are not that floor.** They decide when a source's yield may be judged. `source_yield_alarm_point` is a threshold on a ratio, not a clamp: `reliability_floor` is the lowest a factor may reach, and calling this one a floor too is how the two get confused. `source_yield_alarm_min_decisions` counts decisions a source made, where `source_yield_min_complete_days` counts days of record - a busy source clears the first in days and a weekly one may never clear it, which is the right answer for both.

**`source_quality_auto_retire` files nothing.** The code that filed a retirement from a completed dwell is gone, so no job files one and the saved retirement rows are the whole record. The console draws the dwell countdown, and marks a source retired in that record when a saved retirement row names it. The flag only decides whether the panel adds its sentence ([what the panel draws](../console-design/what-the-quality-and-source-panels-draw.md#a-saved-countdown-is-drawn-as-an-area-never-as-a-fraction-in-a-chip)).

## A feed does not declare its articles' form

There is no `form` field on active or retired feeds. One feed can link to both
articles and abstracts. [Extraction](summary-length.md#what-extraction-records-and-what-it-refuses)
records what it actually read, after fetching the page.

## An address may be kept out before anything is fetched

`harvest.url_exclusions` in `config/feed-ingest-plan.json` is a list of rules that
keep an address out of the candidate pool. A rule names a host, an absolute path
prefix and whether subdomains match, and an address is kept out when its host
matches and its path equals the prefix or sits under it. The entries are a
source-curation decision and belong in `config/` rather than in the contract
(Guardrail #6). The planner applies the list before an article is downloaded and
screening rechecks it ([feed-screening.md](../../architecture/sources/feed-screening.md#gates-and-timing)).
What it is for, and why the control cannot live at the faithfulness score, is
[../../architecture/sources/discovery.md](../../architecture/sources/discovery.md#an-address-a-healthy-feed-should-not-have-offered).

An address that failed today is a different question, and its knob is a memory
rather than a guard: `collect.settled_failure_codes` is on
[run-limits.md](run-limits.md#a-guard-is-not-a-limit-and-its-name-has-to-say-so),
with the rest of the vocabulary that separates a guard from an alarm.

## Design rationale

A curated retirement is not proof that a host serves only templates.
`energymonitor` remains retired in `config/sources.json`, but the review that
retired it found real article bodies in most of its recorded outcomes. A review
must include successful outcomes as well as failures; reading only failures
would misclassify a working publisher. Its retirement is a source-selection
decision, not evidence for a template detector. Restoring it requires a curated
registry change.

## See also

- [../config.md](../config.md) - what a knob is, and what is not one.
- [../feed.md](../feed.md) - what a feed is, and what a source registers.
- [../../architecture/sources/health.md](../../architecture/sources/health.md) - what the saved rows say, and what the yield window costs.
- [../../architecture/sources/feed-availability.md](../../architecture/sources/feed-availability.md) - the planner's own rest and retirement controls.
- [../../architecture/sources/feed-ingest-policies.md](../../architecture/sources/feed-ingest-policies.md) - the planner settings that read `collect.reliability_floor` and `collect.reliability_window_days`.
- [../../architecture/sources/discovery.md](../../architecture/sources/discovery.md) - why an address can be kept out before it is fetched.
- [../../architecture/sources/freshness.md](../../architecture/sources/freshness.md) - the run cadence, and which failures are worth retrying today.
- [../../reference/source-yield.md](../../reference/source-yield.md) - the measured yield each source has returned.
