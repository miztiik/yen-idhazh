"""Where a story sits on the published day, and the frame a person sets over its head."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model
from idhazh.contracts.knobs.removed import refuse_a_removed_knob

CLUSTER_RECIPE_FILE: Final = "config/cluster-stories/presets/initial.json"

#: Story-clustering settings retired from `assemble` in `config/idhazh.json` on
#: 2026-12-13, each pointing to its live key in the cluster-stories recipe.
RETIRED_ASSEMBLE_SETTINGS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "group_identical_titles": f"group_identical_titles in {CLUSTER_RECIPE_FILE}",
        "same_story": f"policy in {CLUSTER_RECIPE_FILE}",
        "same_story_window_hours": f"window_hours in {CLUSTER_RECIPE_FILE}",
    }
)

#: Every `assemble` name this block used to carry, and where each one went.
SUPERSEDED_ASSEMBLE_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "duplicate_similarity_min": f"policy.floor_min in {CLUSTER_RECIPE_FILE}",
        **RETIRED_ASSEMBLE_SETTINGS,
    }
)


class TopStoriesApiConfig(Model):
    """How `stage_assemble` talks to the local TypeScript Top stories API.

    The listener address comes from committed `config/hono-server.json`
    (`listeners.top-stories`) rather than an arbitrary URL knob or environment
    variable (Guardrail #11). This block holds only the switch and local
    transport bounds.
    """

    enabled: bool = Field(
        default=False,
        description=(
            "Whether `stage_assemble` calls the local TypeScript Top stories "
            "service over loopback. Defaults to false for standalone clones "
            "without a running listener; committed config/idhazh.json enables "
            "it in production."
        ),
    )
    request_timeout_seconds: float = Field(
        default=10.0,
        gt=0.0,
        le=60.0,
        description=(
            "Maximum seconds to wait for the local Top stories listener to answer "
            "one selection request before failing fast."
        ),
    )
    max_response_bytes: int = Field(
        default=1_048_576,
        ge=4096,
        description=(
            "Maximum response size in bytes accepted from the local Top stories "
            "listener before refusing the reply."
        ),
    )


class AssembleConfig(Model):
    """What the published day does with the items a run finished.

    Its own group rather than a knob under `assist`, because `AppearanceConfig`
    imports `AssistConfig` whole: a setting the pipeline applies once at build
    time would then also land in `config/appearance.json`, where it has no
    reader and no meaning.
    """

    top_stories_api: TopStoriesApiConfig = Field(default_factory=TopStoriesApiConfig)

    @model_validator(mode="before")
    @classmethod
    def _refuse_a_removed_knob(cls, data: Any) -> Any:
        return refuse_a_removed_knob("assemble", data, SUPERSEDED_ASSEMBLE_NAMES)


class PlacementConfig(Model):
    """The frame a person sets over the head of the published day, and what age does to it.

    Nobody reads this digest before it publishes and it publishes five times a
    day, so a standing editorial decision can only reach a reader as arithmetic
    that runs without one. These six numbers are that decision. The rule they
    express and the measurements behind them are in docs/concepts/placement.md.

    Every cap here displaces and none of them shortens: a story a cap holds out
    of the head keeps its place in the day, lower down. A reader cannot see what
    was left out, so leaving something out is the one thing a frame may not buy.

    The three `freshness_` numbers are not caps and take nothing away either.
    They are one curve, read when the page is drawn rather than when the story
    was planned, and they decide where a story that has been running all day
    sits against one that broke an hour ago. `placement.freshness_multiplier`
    owns the arithmetic.
    """

    head_items: int = Field(
        default=20,
        ge=0,
        description=(
            "How many of the day's first stories the frame governs. A COUNT and never "
            "a share: what a reader sees before deciding whether to scroll does not "
            "grow with the day, and a share of a 731-story day is a head nobody "
            "reaches (Jony, 2026-09-11). The stream pages at twelve, so 20 is the "
            "cold load plus one page action. Past this slot the order is the score's "
            "alone. 0 switches the frame off and publishes the score's order whole."
        ),
    )
    max_desk_in_head: int = Field(
        default=5,
        ge=1,
        description=(
            "How many of the first head_items stories one desk may hold. 5 of 20 with "
            "five desks is the largest cap that still guarantees three different desks "
            "in the first twelve stories - the cold load - and four in the first "
            "twenty; 6 guarantees only two in the first twelve. Set on what the reader "
            "is guaranteed rather than on how often it fires, because measurement "
            "killed the alternative: over the 13 committed days carrying rank_score, "
            "read 2026-09-13 on Intel Core i7-1265U / Windows 11 / Python 3.14.2, the "
            "biggest desk in the top 20 ran at a median of 12 and reached all 20 on "
            "2026-09-07, so EVERY cap from 4 to 10 fires on 85 percent of days or more "
            "and 'rarely binds' was not available to buy. Ruled 5 by Jony and by "
            "Editor independently. Raising it costs desks on the first screen; "
            "lowering it to 4 pins the head at four of each desk every day, which is a "
            "quota rather than a cap and cannot report a day one desk genuinely owned."
        ),
    )
    head_no_repeat: int = Field(
        default=10,
        ge=0,
        description=(
            "How far down the head one feed may not repeat. No feed holds more than "
            "one of the first this-many stories. Measured over the same 13 days, the "
            "biggest feed in the first ten ran from 3 to 8, so this is load-bearing "
            "rather than decorative. 0 switches the feed rule off and leaves the desk "
            "cap alone."
        ),
    )

    freshness_offset_hours: float = Field(
        default=6.0,
        ge=0.0,
        description=(
            "How many hours a story keeps its whole score before age counts against it "
            "at all. A flat shoulder rather than a curve that starts falling at minute "
            "one: a story nothing has had time to answer yet should not be marked down "
            "for being new. 6 hours is an ESTIMATE and not a measurement - the day "
            "publishes five times, so 6 hours is about one publishing cycle, which is "
            "the shortest shoulder that lets a story reach the next run at full value. "
            "What would overturn it is the published age of the stories that actually "
            "led each committed day. 0 removes the shoulder, and age starts counting "
            "from the minute a story appeared."
        ),
    )
    freshness_scale_hours: float = Field(
        default=24.0,
        gt=0.0,
        description=(
            "How far past the shoulder a story has to be before it is worth "
            "freshness_decay_at_scale of what it was. Read the two as one sentence: at "
            "this many hours past the shoulder, a story keeps that much of its score. "
            "The width of the curve is derived from those two numbers rather than "
            "typed, so a person sets a sentence they can read instead of a variance "
            "nobody can picture. 24 hours is one day, so the shipped pair says a "
            "story that has been running for a whole day past its "
            "shoulder is worth half."
        ),
    )
    freshness_decay_at_scale: float = Field(
        default=0.5,
        gt=0.0,
        le=1.0,
        description=(
            "What a story is worth freshness_scale_hours past the shoulder, as a share "
            "of what it was worth inside it. 0.5 is half, so the number reads as a "
            "half-life. Exactly 1.0 switches the whole "
            "curve off: every story scores 1.0 at every age and the leading block is "
            "ordered the way it was before the curve existed. That is the revert, and "
            "it is one edit to one line."
        ),
    )

    @model_validator(mode="after")
    def _window_fits_the_head(self) -> Self:
        """A no-repeat window wider than the head governs slots the frame does not.

        It would read as a live rule and do nothing past head_items, which is the
        kind of dead knob a later reader treats as load-bearing.
        """
        if self.head_no_repeat > self.head_items:
            raise ValueError(
                "head_no_repeat is a window inside the head, so it cannot be wider "
                "than head_items"
            )
        return self


class LensWeightsConfig(Model):
    """What a run asks about its own lens weights, and how much of the answer it keeps.

    A lens weight is a number somebody picked, and nothing committed said what a
    different number would have done. Every run now scores a bounded pool of its
    candidates twice - once at the committed weights and once at a candidate
    weight - and files both to the counterfactual-scores ledger. Nothing here
    moves a weight, an item, or a published payload. These knobs decide what the
    run asks and how many rows it leaves behind.

    The ledger is appended to forever, so every knob here is a bound on ONE
    run's work rather than on the archive's size (CLAUDE.md Guardrail #12).
    `window_days` is the other end of the same rule: it is how far back a reader
    of the ledger may look, and the ledger's compaction keeps at least that much.
    """

    counterfactual_multiplier: float = Field(
        default=1.25,
        gt=0.0,
        description=(
            "What the counterfactual multiplies each committed lens weight by. Above "
            "1.0 on purpose: a heavier weight is the question a committed archive "
            "cannot answer afterwards, because it is the one that would have lifted a "
            "story the run refused, and a refused story leaves no other trace. 1.25 is "
            "an ESTIMATE and has not been measured - it is large enough to move a "
            "story across the cut on a crowded desk and small enough to stay inside "
            "the step a later tuning loop would allow. Exactly 1.0 asks nothing: both "
            "scores come out equal and every row is a byte with no question in it."
        ),
    )
    counterfactual_refused_per_desk: int = Field(
        default=20,
        ge=0,
        description=(
            "How many of each desk's refused candidates the run records, highest score "
            "first. Everything the run TOOK is recorded whatever this says. 20 keeps "
            "the band around the cut, where a bonus decides; a candidate further down "
            "would not cross under any weight this probe asks about, so its row carries "
            "no question. At about 80 items taken and five desks this is roughly 180 "
            "rows a run. 0 records the taken items alone."
        ),
    )
    window_days: int = Field(
        default=30,
        ge=1,
        description=(
            "How far back a reader of the counterfactual ledger may look, and so the "
            "least the ledger's compaction keeps. Both ends of one rule, in one knob, "
            "because a window a reader opens and a window the compaction keeps have to "
            "be the same window or the reader reads a hole. 30 days is an ESTIMATE: long "
            "enough that a lens firing a few times a day still has a few hundred rows "
            "in it, short enough that a weight changed last month is not still being "
            "argued from."
        ),
    )
