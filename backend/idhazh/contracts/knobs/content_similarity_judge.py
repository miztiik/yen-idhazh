"""Which execution settings belong only to the content-similarity judge?"""

import math
from typing import Annotated, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import DateStamp, Model
from idhazh.contracts.story_similarity_diagnostics import (
    MAX_FIT_PAIRS,
    MAX_SCORE_BASELINE_DAYS,
    MAX_SCORE_BINS,
    ProbabilityBins,
    ScoreCutoff,
)
from idhazh.contracts.story_similarity_pair_verdict import PairBucket

#: How far a quotient may sit from a whole number and still be one. A width such as 0.04 over
#: 0.01 is 4.000000000000001 in floating point, and the grid is counted in whole slices.
_WHOLE_NUMBER_NOISE: Final = 1e-9

#: How far a threshold may sit from a grid line, counted in slices, and still be on it. 0.58
#: over a slice of 0.01 is 57.99999999999999 slices, and a rounding down that trusted that last
#: digit would put 0.58 one slice low.
GRID_NOISE: Final = 1e-9

#: How far two scores may differ by floating-point arithmetic alone: 0.93 less 0.81 is
#: 0.12000000000000011, and a gap of exactly 0.12 is not under 0.12.
_SCORE_NOISE: Final = 1e-9

# Above this limit the pinned runtime treats an upper grammar repetition bound
# as unlimited (llama.cpp b12359, src/llama-grammar.cpp).
GRAMMAR_REPETITION_LIMIT: Final = 2000
TokenId = Annotated[int, Field(strict=True, ge=0)]
SliceEdgeRatio = Annotated[float, Field(strict=True, gt=0.0, le=1.0, allow_inf_nan=False)]


def threshold_ticks(lower: float, upper: float, *, slice_width: float) -> tuple[int, int]:
    """The grid lines the two thresholds round to, counted in slices from zero.

    The lower threshold rounds down and the upper one up, so the range between them is never
    narrower than they say. The draw cuts its slices from these two numbers and the loader
    refuses starts that leave them no room, so the two read one answer.
    """
    per_unit = round(1.0 / slice_width)
    return math.floor(lower * per_unit + GRID_NOISE), math.ceil(upper * per_unit - GRID_NOISE)


class DrawBucketWeights(Model):
    """How `pair_budget` is split proportionally across all five score buckets."""

    fully_dissimilar: int = Field(
        ge=1,
        description=(
            "Weight of the lightly sampled end below the lower straddling thin band. Weights are "
            "relative: only their proportions across all five buckets matter."
        ),
    )
    lower_thin: int = Field(
        ge=1,
        description="Weight of the straddling thin slices around the lower bound threshold.",
    )
    middle_coarse: int = Field(
        ge=1,
        description="Weight of the coarse slices that fill the range between the two thin bands.",
    )
    upper_thin: int = Field(
        ge=1,
        description="Weight of the straddling thin slices around the upper bound threshold.",
    )
    fully_similar: int = Field(
        ge=1,
        description="Weight of the lightly sampled end above the upper straddling thin band.",
    )


class DrawConfig(Model):
    """How the nightly draw cuts the score range into slices and spends its budget."""

    pair_budget: int = Field(
        ge=1,
        description=(
            "Maximum live pairs a night to judge, shared over the council's shards. Sparse "
            "nights may draw fewer when buckets cannot fill their planned ceilings. The judge "
            "refuses a draw whose full budget cannot fit the council's window."
        ),
    )
    slice_width: float = Field(
        gt=0.0,
        le=1.0,
        description=(
            "Width of the thin slices, and the grid every slice edge sits on. One over it is a "
            "whole number, so -1 and 1 lie on the grid. The draw rounds the lower bound "
            "threshold down and the upper one up to this grid."
        ),
    )
    thin_band_half_width: float = Field(
        gt=0.0,
        le=1.0,
        allow_inf_nan=False,
        description=(
            "Half-width on each side of each threshold covered by its straddling thin band, "
            "a whole number of thin slices. Outer band edges clamp so each lightly sampled "
            "end keeps at least one thin slice."
        ),
    )
    coarse_slice_width: float = Field(
        gt=0.0,
        le=1.0,
        description=(
            "Width of the coarse slices between the two thin bands, a whole number of thin "
            "slices. The last coarse slice is narrower when the range does not divide."
        ),
    )
    bucket_weights: DrawBucketWeights
    lower_slice_edge_ratio: SliceEdgeRatio | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description=(
            "Lower-band weight at either outer edge relative to the center, before weighting "
            "by slice width. Omission or null keeps the even per-slice allocation."
        ),
    )
    upper_slice_edge_ratio: SliceEdgeRatio | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description=(
            "Upper-band weight at either outer edge relative to the center, before weighting "
            "by slice width. Omission or null keeps the even per-slice allocation."
        ),
    )
    slice_overflow_factor: float = Field(
        default=1.0,
        ge=1.0,
        allow_inf_nan=False,
        description=(
            "Multiplier on each bucket's average per-slice share that caps how many pairs one "
            "slice may absorb when sibling slices are sparse. At 1.0 no slice exceeds ceil(B / k)."
        ),
    )
    min_pairs_per_slice: int = Field(
        default=1,
        ge=1,
        description=(
            "Target minimum planned pairs per slice when a bucket is funded. Multi-slice buckets "
            "coarsen their grid step when their budget cannot fund finer slices at this floor."
        ),
    )
    thresholds_lookback_days: int = Field(
        ge=1,
        description=(
            "The newest threshold-history row dated before the night and inside this many days "
            "sets the thresholds the draw follows. With none inside it, the configured starts do."
        ),
    )

    def bucket_budgets(self) -> dict[PairBucket, int]:
        """Split `pair_budget` across the five buckets by largest remainder.

        Remainder ties break by descending bucket weight, then score order, so slice cutting
        and draw allocation read one integer ceiling per bucket.
        """
        weights: dict[PairBucket, int] = {
            PairBucket.FULLY_DISSIMILAR: self.bucket_weights.fully_dissimilar,
            PairBucket.LOWER_THIN: self.bucket_weights.lower_thin,
            PairBucket.MIDDLE_COARSE: self.bucket_weights.middle_coarse,
            PairBucket.UPPER_THIN: self.bucket_weights.upper_thin,
            PairBucket.FULLY_SIMILAR: self.bucket_weights.fully_similar,
        }
        total = self.pair_budget
        whole = sum(weights.values())
        shares = {bucket: total * weight // whole for bucket, weight in weights.items()}
        leftover = total - sum(shares.values())
        by_remainder = sorted(
            enumerate(PairBucket),
            key=lambda item: (
                -((total * weights[item[1]]) % whole),
                -weights[item[1]],
                item[0],
            ),
        )
        for _, bucket in by_remainder[:leftover]:
            shares[bucket] += 1
        return shares

    @model_validator(mode="after")
    def _the_slices_lie_on_one_grid(self) -> Self:
        """Edges are counted in whole thin slices so -1, 1 and every threshold meet the grid."""
        per_unit = 1.0 / self.slice_width
        if abs(per_unit - round(per_unit)) > _WHOLE_NUMBER_NOISE:
            raise ValueError(
                f"slice_width {self.slice_width} does not divide 1 into whole slices"
            )
        per_half_band = self.thin_band_half_width / self.slice_width
        if per_half_band < 1.0 - _WHOLE_NUMBER_NOISE or abs(
            per_half_band - round(per_half_band)
        ) > _WHOLE_NUMBER_NOISE:
            raise ValueError(
                f"thin_band_half_width {self.thin_band_half_width} is not a whole number of "
                f"slice_width {self.slice_width} slices"
            )
        per_coarse = self.coarse_slice_width / self.slice_width
        if per_coarse < 1.0 - _WHOLE_NUMBER_NOISE or abs(per_coarse - round(per_coarse)) > (
            _WHOLE_NUMBER_NOISE
        ):
            raise ValueError(
                f"coarse_slice_width {self.coarse_slice_width} is not a whole number of "
                f"slice_width {self.slice_width} slices"
            )
        return self


class ThresholdsConfig(Model):
    """Where the two thresholds start, what defines each, and how a night is allowed to move them.

    A night reads the pairs of the last `window_nights` nights (expanding day by day up to
    `max_window_nights` when usable pairs near a threshold are below `minimum_usable_pairs`),
    fits a curve through the judge's answers, and finds the score where the same-story share
    reaches the threshold's level. The gap between that score and the threshold is acted on
    only when it is big enough, has stood long enough and rests on enough pairs, and then
    only by a limited step: out fast and in slowly, because a threshold sitting too far
    inside the doubtful range leaves wrong answers in a bucket the draw barely checks.
    """

    lower_start: float = Field(
        ge=-1.0,
        le=1.0,
        description=(
            "The lower bound threshold the draw follows when no threshold-history row is recent "
            "enough. Below it pairs are fully dissimilar."
        ),
    )
    upper_start: float = Field(
        ge=-1.0,
        le=1.0,
        description=(
            "The upper bound threshold the draw follows when no threshold-history row is recent "
            "enough. Above it pairs are fully similar."
        ),
    )
    lower_share_level: float = Field(
        gt=0.0,
        lt=1.0,
        description=(
            "The same-story share that defines the lower bound threshold: the score where the "
            "fitted curve reaches it. This marks the entry to the ambiguous range, not a "
            "similarity score or a share of the draw budget."
        ),
    )
    upper_share_level: float = Field(
        gt=0.0,
        lt=1.0,
        description=(
            "The same-story share that defines the upper bound threshold: the score where the "
            "fitted curve reaches it. High, because above the upper threshold pairs are fully "
            "similar and almost all should be called the same story. Above the lower share level."
        ),
    )
    window_nights: int = Field(
        ge=1,
        description=(
            "Minimum UTC days, ending on the night, of pair-verdicts the estimate reads. "
            "Several nights are pooled because one night's pairs near a threshold are too few "
            "to place it; when still short of `minimum_usable_pairs`, the review expands day "
            "by day up to `max_window_nights`."
        ),
    )
    max_window_nights: int | None = Field(
        default=None,
        ge=1,
        description=(
            "Maximum UTC days, ending on the night, of pair-verdicts the estimate may expand "
            "to when `window_nights` holds fewer than `minimum_usable_pairs` usable pairs near "
            "a threshold. When omitted or null, the window stays fixed at `window_nights`."
        ),
    )
    near_threshold_width: float = Field(
        gt=0.0,
        description=(
            "How far either side of a threshold a pair may score and still be evidence for "
            "it. Pairs farther away say almost nothing about where the share crosses a level."
        ),
    )
    minimum_usable_pairs: int = Field(
        ge=1,
        description=(
            "The fewest usable pairs near a threshold, over the window, that a night may act "
            "on. Fewer holds the threshold, and the estimate is still stored."
        ),
    )
    ignore_range: float = Field(
        gt=0.0,
        description=(
            "A gap between the estimate and the threshold this small or smaller is not acted "
            "on: it is inside what a night's evidence can tell apart from no change."
        ),
    )
    nights_running_required: int = Field(
        ge=1,
        description=(
            "How many nights in a row the gap has to be beyond the ignore range, in the same "
            "direction, before a threshold moves. One is no confirmation."
        ),
    )
    widening_step: float = Field(
        gt=0.0,
        description=(
            "The most a threshold moves in a night when moving out: the lower one down, the "
            "upper one up. Out is fast, so the doubtful range grows as soon as the evidence "
            "says it should."
        ),
    )
    narrowing_step: float = Field(
        gt=0.0,
        description=(
            "The most a threshold moves in a night when moving in: the lower one up, the upper "
            "one down. In is slow, because a threshold too far inside the doubtful range "
            "leaves wrong answers in a bucket the draw barely checks."
        ),
    )
    far_gap: float = Field(
        gt=0.0,
        description=(
            "A gap larger than this is far: the threshold is a long way from where the "
            "evidence puts it, and takes the far gap step in either direction."
        ),
    )
    far_gap_step: float = Field(
        gt=0.0,
        description=(
            "The most a threshold moves in a night, in or out, when the gap is far, so a bad "
            "start is found in a few nights and not in many."
        ),
    )
    lowest_lower_threshold: float = Field(
        ge=-1.0,
        le=1.0,
        description=(
            "The lowest score the lower bound threshold may reach. A move that would pass it "
            "stops here."
        ),
    )
    highest_upper_threshold: float = Field(
        ge=-1.0,
        le=1.0,
        description=(
            "The highest score the upper bound threshold may reach. A move that would pass it "
            "stops here."
        ),
    )
    smallest_gap: float = Field(
        gt=0.0,
        description=(
            "The least distance between the two thresholds. A move that would bring them "
            "closer stops here, because the draw cannot cut non-overlapping straddling thin "
            "bands from a narrower range."
        ),
    )
    pull_start_steepness: float = Field(
        gt=0.0,
        description=(
            "The steepness every curve fit is pulled towards until enough nights of fitted "
            "steepness exist to take their median instead."
        ),
    )
    pull_spread: float = Field(
        gt=0.0,
        description=(
            "How loosely the fit is held to the pull centre: the standard deviation of the "
            "pull on the steepness. A smaller spread pulls harder."
        ),
    )
    pull_window_nights: int = Field(
        ge=1,
        description=(
            "How many UTC days before the night of fitted steepness the pull centre is the "
            "median of."
        ),
    )
    pull_minimum_nights: int = Field(
        ge=1,
        description=(
            "How many nights of fitted steepness the median needs. Fewer, and the pull centre "
            "is the starting steepness."
        ),
    )

    @property
    def effective_max_window_nights(self) -> int:
        """Maximum UTC days of pair-verdicts the review reads, defaulting to `window_nights`."""
        return self.window_nights if self.max_window_nights is None else self.max_window_nights

    @model_validator(mode="after")
    def _the_two_share_levels_and_the_pull_window_are_in_order(self) -> Self:
        """The lower level is below the upper, and each window holds at least its minimum.

        A threshold row refuses a lower share level that is not below the upper one, so a
        config that allowed it would pass here and fail every night when the row is filed.
        """
        if self.lower_share_level >= self.upper_share_level:
            raise ValueError(
                f"lower_share_level {self.lower_share_level} is not below upper_share_level "
                f"{self.upper_share_level}"
            )
        if self.max_window_nights is not None and self.max_window_nights < self.window_nights:
            raise ValueError(
                f"max_window_nights {self.max_window_nights} is below window_nights "
                f"{self.window_nights}"
            )
        if self.pull_minimum_nights > self.pull_window_nights:
            raise ValueError(
                f"pull_minimum_nights {self.pull_minimum_nights} is above pull_window_nights "
                f"{self.pull_window_nights}, so the median could never have enough nights"
            )
        return self

    @model_validator(mode="after")
    def _a_far_gap_is_a_gap_that_is_acted_on_and_takes_no_smaller_step_than_a_near_one(
        self,
    ) -> Self:
        """A far gap is beyond the ignore range and moves a threshold as far as a near one.

        A far gap takes its own step in either direction. If that step were under a near step,
        a larger gap would move a threshold less than a smaller one, and if the far gap were not
        beyond the ignore range, no gap would ever be near and the two near steps would be
        settings nothing reads.
        """
        if self.far_gap <= self.ignore_range:
            raise ValueError(
                f"far_gap {self.far_gap} is not above ignore_range {self.ignore_range}, so no "
                "gap acted on would be near"
            )
        near = max(self.widening_step, self.narrowing_step)
        if self.far_gap_step < near:
            raise ValueError(
                f"far_gap_step {self.far_gap_step} is under the near step of {near}, so a far "
                "gap would move a threshold less than a near one"
            )
        return self


class ContentSimilarityDiagnosticsConfig(Model):
    """Settings for observation only, independent of sampling and publication."""

    cutoff: ScoreCutoff = 0.87
    score_bins: int = Field(default=40, strict=True, ge=2, le=MAX_SCORE_BINS)
    score_baseline_days: int = Field(default=7, strict=True, ge=1, le=MAX_SCORE_BASELINE_DAYS)
    score_baseline_lookback_days: int = Field(
        default=28, strict=True, ge=1, le=MAX_SCORE_BASELINE_DAYS
    )
    score_psi_share_floor: float = Field(default=1e-6, strict=True, gt=0.0, allow_inf_nan=False)
    probability_bins: ProbabilityBins = 10
    fit_pair_limit: int = Field(default=MAX_FIT_PAIRS, strict=True, ge=1, le=MAX_FIT_PAIRS)

    @model_validator(mode="after")
    def _the_baseline_and_floor_fit_the_window_and_bins(self) -> Self:
        if self.score_baseline_days > self.score_baseline_lookback_days:
            raise ValueError("score_baseline_days cannot exceed score_baseline_lookback_days")
        if self.score_psi_share_floor >= 1 / self.score_bins:
            raise ValueError("score_psi_share_floor must be below one bin's uniform share")
        return self


class BoundedThinkingConfig(Model):
    """The token envelope a thinking judge must prove against its live tokenizer."""

    max_reasoning_tokens: int = Field(strict=True, gt=0, le=GRAMMAR_REPETITION_LIMIT)
    end_token_ids: tuple[TokenId, ...] = Field(
        min_length=1, description="The closing token followed by the post-close framing tokens.",
    )

    @model_validator(mode="after")
    def _boundary_can_only_close_once(self) -> Self:
        if self.end_token_ids[0] in self.end_token_ids[1:]:
            raise ValueError("the closing token cannot also appear in post-close framing")
        return self


class ContentSimilarityJudgeConfig(Model):
    """How the judge runs and which diagnostics its configuration describes."""

    draw: DrawConfig
    thresholds: ThresholdsConfig
    diagnostics: ContentSimilarityDiagnosticsConfig = Field(
        default_factory=ContentSimilarityDiagnosticsConfig
    )
    flush_every_pairs: int = Field(
        ge=1,
        description=(
            "Pairs completed before rewriting the verdict file. One preserves every "
            "completed pair if a shard dies; the bounded rewrite is cheap beside a call."
        ),
    )
    judge_temperature: float = Field(
        ge=0.0,
        le=2.0,
        description=(
            "Decoder temperature for both orders. Zero measures order disagreement "
            "without adding sampling noise; the summarizer's temperature stays separate."
        ),
    )
    bounded_thinking: BoundedThinkingConfig | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description=(
            "One request per order with bounded reasoning and a constrained verdict. "
            "Omission retains the original decode policy for this config."
        ),
    )
    request_timeout_minutes: float | None = Field(
        default=None,
        strict=True,
        gt=0,
        allow_inf_nan=False,
        exclude_if=lambda value: value is None,
        description=(
            "Wait per judge inference POST. Omission uses the model preset's timeout; "
            "template and tokenizer probes always use the preset."
        ),
    )
    version: DateStamp = Field(
        description=(
            "UTC date (YYYY-MM-DD) of the last edit to this file that changed a value, "
            "bumped in the same commit as that edit. A night records the date of each "
            "config file it read, so its results say which tuning produced them. It is a "
            "revision date and never a schema version, so it needs no migration. The "
            "loader refuses a date that does not exist or has not arrived yet."
        ),
    )

    @model_validator(mode="after")
    def _bounded_thinking_keeps_the_verdict_greedy(self) -> Self:
        if self.bounded_thinking is not None and self.judge_temperature != 0:
            raise ValueError("bounded_thinking requires judge_temperature=0 for the shared sampler")
        return self

    @model_validator(mode="after")
    def _the_starts_leave_room_for_both_thin_runs_and_both_lightly_sampled_ends(self) -> Self:
        """A draw cut from these starts has every slice it names, with none overlapping.

        The starts are rounded onto the grid the way the draw rounds them, so a start that
        fits here fits when the draw cuts its slices. Each straddling thin band reaches
        `thin_band_half_width` inward from its threshold, so the rounded thresholds must sit at
        least twice that half-width apart, and each lightly sampled end needs at least one thin
        slice of room before -1 or 1.
        """
        width = self.draw.slice_width
        half_ticks = round(self.draw.thin_band_half_width / width)
        lower, upper = self.thresholds.lower_start, self.thresholds.upper_start
        lower_tick, upper_tick = threshold_ticks(lower, upper, slice_width=width)
        per_unit = round(1.0 / width)
        if lower_tick <= -per_unit:
            raise ValueError(
                f"lower_start {lower} leaves the fully dissimilar end under one slice wide"
            )
        if upper_tick >= per_unit:
            raise ValueError(
                f"upper_start {upper} leaves the fully similar end under one slice wide"
            )
        if upper_tick - lower_tick < 2 * half_ticks:
            raise ValueError(
                f"the starts {lower} and {upper} are {upper - lower:.4f} apart, and "
                f"straddling thin bands of half-width {self.draw.thin_band_half_width:.4f} "
                f"need {2 * half_ticks * width:.4f}"
            )
        return self

    @model_validator(mode="after")
    def _the_limits_and_the_smallest_gap_leave_the_thresholds_room_the_draw_can_cut(self) -> Self:
        """A threshold that moves to a limit still leaves the draw every slice it names.

        The thresholds move only between the lowest and highest allowed scores and never closer
        than the smallest gap, so a draw cut from any place they can reach needs what the starts
        were checked for: a thin slice of fully dissimilar and of fully similar range at the
        ends, and non-overlapping straddling thin bands between. The starts must also stand
        inside the limits and at least the smallest gap apart, or the first night would be cut
        short by a limit it began outside. This runs after the check of the starts, so a start
        that fails both is refused for its own reason.
        """
        rules = self.thresholds
        width = self.draw.slice_width
        half_ticks = round(self.draw.thin_band_half_width / width)
        per_unit = round(1.0 / width)
        lowest_tick, highest_tick = threshold_ticks(
            rules.lowest_lower_threshold, rules.highest_upper_threshold, slice_width=width
        )
        if lowest_tick <= -per_unit:
            raise ValueError(
                f"lowest_lower_threshold {rules.lowest_lower_threshold} leaves the fully "
                "dissimilar end under one slice wide"
            )
        if highest_tick >= per_unit:
            raise ValueError(
                f"highest_upper_threshold {rules.highest_upper_threshold} leaves the fully "
                "similar end under one slice wide"
            )
        if rules.smallest_gap * per_unit + GRID_NOISE < 2 * half_ticks:
            raise ValueError(
                f"smallest_gap {rules.smallest_gap} is under the {2 * half_ticks * width:.4f} "
                f"that straddling thin bands of half-width "
                f"{self.draw.thin_band_half_width:.4f} need"
            )
        if rules.lower_start < rules.lowest_lower_threshold:
            raise ValueError(
                f"lower_start {rules.lower_start} is below lowest_lower_threshold "
                f"{rules.lowest_lower_threshold}"
            )
        if rules.upper_start > rules.highest_upper_threshold:
            raise ValueError(
                f"upper_start {rules.upper_start} is above highest_upper_threshold "
                f"{rules.highest_upper_threshold}"
            )
        if rules.upper_start - rules.lower_start + _SCORE_NOISE < rules.smallest_gap:
            raise ValueError(
                f"the starts {rules.lower_start} and {rules.upper_start} are closer than "
                f"smallest_gap {rules.smallest_gap}"
            )
        return self


class ContentSimilarityEvaluationConfig(Model):
    """The explicit offline input ceiling and event-group interval settings."""

    max_cases: int = Field(default=200, strict=True, gt=0)
    confidence_level: float = Field(default=0.95, gt=0, lt=1, allow_inf_nan=False)
    resamples: int = Field(default=2000, strict=True, gt=0)
    resample_seed: int = Field(default=0, strict=True)
