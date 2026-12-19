"""What a feed's record does to it - rest, flag, retire - and how far back the run reads it."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model
from idhazh.contracts.item_health import FailureCode
from idhazh.contracts.knobs.removed import refuse_a_removed_knob

#: The settings the Python plan stage read and nothing reads now, each with the
#: knob that answers the same question. An empty replacement means the setting is
#: gone because what it tuned is gone. A configuration dated before 2026-12-13
#: may still carry them and has them discarded on read; a later one is refused by
#: name.
RETIRED_PLAN_SETTINGS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "availability_rest_runs": "availability_strikes_before_rest",
        "feed_http_410_runs_before_retirement": "",
        "robots_denied_recheck_runs": "",
        "robots_unreachable_recheck_runs": "",
        "max_per_source": "",
        "max_source_share_per_day": "",
        "tier_weights": "taxonomy.source_tiers",
        "carriage_step": "",
        "watchlist_bonus": "",
        "recency_weight": "triage.recency_weight in config/feed-ingest-plan.json",
        "recency_half_life_hours": "triage.recency_half_life_hours in config/feed-ingest-plan.json",
        "max_age_hours": "curate_articles.global_age_ceiling_hours in config/feed-ingest-plan.json",
        "blocked_url_markers": "harvest.url_exclusions in config/feed-ingest-plan.json",
        "dedup_similarity_min": "",
        "dedup_enforce": "",
    }
)

#: Every `collect` name this block used to carry, and the knob that answers the
#: same question now. A config still spelling one is refused by name.
SUPERSEDED_COLLECT_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {"quarantine_after_failures": "availability_strikes_before_rest", **RETIRED_PLAN_SETTINGS}
)


#: The one sentinel a lookback window uses to say "never forget". Not 0, which
#: reads as "look back nothing", and not a very large number, which is a cover
#: that silently becomes finite the day the archive outgrows it.
UNBOUNDED_WINDOW: Final = -1


class CollectConfig(Model):
    availability_strikes_before_rest: int = Field(
        default=5,
        ge=1,
        description=(
            "Consecutive results that count against a feed before a run stops asking "
            "it, and how many runs that rest then lasts. One number for both counters "
            "because there is one question here - how much evidence is enough - and "
            "discover.resting takes it once. It replaced quarantine_after_failures, "
            "carrying the same 5: the old name read as a policy about "
            "quarantine and this one is named for what it counts."
        ),
    )
    source_yield_min_complete_days: int = Field(
        default=30,
        ge=1,
        description=(
            "Complete days of item-health evidence a per-source yield judgement needs "
            "before it may be made at all. Below it any yield threshold is an estimate "
            "rather than a measurement (Guardrail #10), and no source may be demoted on one."
        ),
    )
    source_yield_alarm_point: float = Field(
        default=0.5,
        gt=0.0,
        le=1.0,
        description=(
            "The yield below which a run names a source on its own summary - the share "
            "of the addresses a source decided that it turned into a story. It raises a "
            "flag for a person and moves nothing on its own: it never rests a feed, "
            "never scales a rank and never edits config/sources.json. The committed "
            "record is bimodal with a wide empty band in the middle, and the default "
            "sits inside it, so anywhere across that band names the same sources and "
            "the exact number is cheap. It is an alarm point and not a floor - "
            "reliability_floor clamps a factor, this compares a ratio, and one word "
            "for both is how the two get confused."
        ),
    )
    source_yield_alarm_min_decisions: int = Field(
        default=30,
        ge=1,
        description=(
            "Addresses a source must have decided before its yield may raise the alarm. "
            "A low yield and a low volume are independent axes, and without this floor "
            "the alarm's first run names a source the project already ruled it keeps. "
            "Distinct from source_yield_min_complete_days, which counts days of record "
            "rather than decisions a source made, because a busy source clears this in "
            "a few days and a weekly one may never clear it - which is the correct "
            "answer for both. The cost is delay: a busy source spends those days, and "
            "the addresses it spends getting there buy the protection."
        ),
    )
    source_quality_dwell_days: int = Field(
        default=14,
        ge=1,
        description=(
            "Running days a source must stay under source_yield_alarm_point before it "
            "retires itself. **A bad week cannot retire anything** - that is the whole "
            "reason this exists, and it is why the number is two weeks rather than "
            "seven days. The run must be unbroken: one day back at or above the alarm "
            "point resets it to zero, so a source that recovers keeps its place. This "
            "is the fourth member of the yield family and extends it rather than "
            "sitting beside it: the alarm point says what counts as too low, the two "
            "evidence floors say when we may judge at all, and this says how long the "
            "answer has to hold."
        ),
    )
    source_quality_auto_retire: bool = Field(
        default=False,
        description=(
            "Whether a completed dwell actually files a retirement row, or only draws "
            "the countdown on /console/voices/. Default false for the first release "
            "because nothing has ever retired on this measurement and the console panel "
            "is what a person reads before trusting it. REMOVAL CONDITION: delete this "
            "flag, and the branch it guards, once one real low-yield retirement has been "
            "reviewed and accepted (Guardrail #6)."
        ),
    )
    settled_failure_codes: tuple[FailureCode, ...] = Field(
        default=(
            FailureCode.ROBOTS_DENIED,
            FailureCode.ROBOTS_UNREACHABLE,
            FailureCode.BLOCKED_ADDRESS,
            FailureCode.HTTP_CLIENT_ERROR,
            FailureCode.PAYWALLED,
            FailureCode.NO_TEXT,
            FailureCode.NOT_PROSE,
            FailureCode.BOILERPLATE,
            FailureCode.CONTAMINATED,
            FailureCode.TOO_SHORT,
            FailureCode.UNSUPPORTED_FORM,
        ),
        description=(
            "Failure codes that exclude an address from later plans on the same UTC "
            "day. The committed config sets the policy; removing a code allows that "
            "code to be retried, and an empty list disables this exclusion. The "
            "planner ignores codes outside its failure vocabulary."
        ),
    )
    reliability_window_days: int = Field(
        default=30,
        ge=30,
        description=(
            "Trailing days of committed feed-health read to score a feed's "
            "reliability - how often its reads carried entries rather than failing or "
            "parsing to nothing. At least 30, because a feed publishes a few times a "
            "day at most and a shorter window would let one bad afternoon set the "
            "factor. The read is bounded by this window and never the whole ledger "
            "(Guardrail #12)."
        ),
    )
    reliability_floor: float = Field(
        default=0.5,
        gt=0.0,
        le=1.0,
        description=(
            "The lowest a reliability factor may reach. The factor scales a feed's "
            "authority and is clamped to the range [floor, 1.0], so it only ever "
            "reduces a score and never removes a feed. At 0.5 the worst a feed's "
            "record can do is halve its authority. An estimate. Only a couple of "
            "feeds in the committed record reach the clamp at all; at a floor of 0 "
            "the worst of them would score no authority and leave the day, which is "
            "the removal this clamp refuses."
        ),
    )
    max_future_hours: float = Field(
        default=6.0,
        ge=0.0,
        description=(
            "A publish date further ahead than this is not believed and the item falls "
            "back to first sight. Feeds that stamp tomorrow would otherwise take the "
            "top slot every single day."
        ),
    )
    seen_window_days: int = Field(
        default=90,
        ge=1,
        description=(
            "How far back the first-sight ledger is consulted. It is counted in days "
            "and the ledger files by day, so the window names the days it reads, and "
            "the ledger's compaction keeps at least those. Older days stay committed "
            "and readable until the compaction's monthly window takes them; they are "
            "just not evidence about today."
        ),
    )
    published_window_days: int = Field(
        default=-1,
        description=(
            "How far back the published record is consulted before an address is "
            "treated as never published. -1 means never forget, and it is the only "
            "sentinel for unbounded - not 0, not null, and not a very large number, "
            "because a large number is a cover that silently becomes finite the day "
            "the archive outgrows it. A finite value must be strictly longer than "
            "seen_window_days: the two ledgers answer the same question from opposite "
            "ends, and a cover that expires first hands an address to a first-sight "
            "ledger that has already forgotten it. The publication step and the TypeScript "
            "planner both read this setting, so an address one refuses the other refuses too."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _refuse_a_removed_knob(cls, data: Any) -> Any:
        return refuse_a_removed_knob("collect", data, SUPERSEDED_COLLECT_NAMES)

    @model_validator(mode="after")
    def _the_published_window_outlives_the_first_sight_store(self) -> Self:
        """The one mistake this knob must make impossible is a republication.

        An address the published record has forgotten, whose first-sighting row
        expires in the same week, reads as first-seen-today. It clears the
        freshness gate and goes out as new, and nothing anywhere holds the
        evidence that it ran before. So EQUAL IS A HOLE, NOT A BOUND: at 90 and
        90 both ledgers forget the same address on the same day. Only two answers
        are safe - never forget, or forget later than the first-sight ledger does.

        Checked after the model rather than on the field, so it re-runs whenever
        either number moves. Raising `seen_window_days` past a finite cover fails
        the config instead of opening the hole quietly.
        """
        if self.published_window_days == UNBOUNDED_WINDOW:
            return self
        if self.published_window_days <= self.seen_window_days:
            raise ValueError(
                f"collect.published_window_days is {self.published_window_days}, which is "
                f"not longer than collect.seen_window_days, which is {self.seen_window_days}. "
                f"Use {UNBOUNDED_WINDOW} to never forget, or a value above "
                f"{self.seen_window_days}. A cover that expires no later than the "
                "first-sight ledger hands it an address neither one remembers, and an "
                "undated re-listing then republishes as new."
            )
        return self
