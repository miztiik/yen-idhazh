"""What sampling geometry did one exact Judge preparation declare?"""

from datetime import date as calendar_date
from itertools import pairwise
from typing import Annotated, ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import ChangelogEntry, Contract, Model, RunId
from idhazh.contracts.story_similarity_diagnostics import (
    DiagnosticCount,
    DiagnosticDate,
    ScoreCutoff,
)
from idhazh.contracts.story_similarity_pair_verdict import PairBucket

ScoreHalfWidth = Annotated[ScoreCutoff, Field(gt=0.0)]


class DrawAttempt(Model):
    """The UTC digest, Council run and attempt, not the digest alone."""

    date: DiagnosticDate = Field(description="UTC digest date.")
    run_id: RunId
    attempt: DiagnosticCount = Field(gt=0)

    def key(self) -> tuple[str, str, int]:
        return self.date, self.run_id, self.attempt

    @model_validator(mode="after")
    def _run_covers_the_digest(self) -> Self:
        opened, _, _ = self.run_id.rpartition("-")
        if calendar_date.fromisoformat(opened).isoformat() != opened or opened < self.date:
            raise ValueError("the Council run cannot precede its UTC digest")
        return self


class ScoreInterval(Model):
    """An interval includes its low edge, not its high edge (except score 1)."""

    low: ScoreCutoff
    high: ScoreCutoff

    @model_validator(mode="after")
    def _positive_width(self) -> Self:
        if self.low >= self.high:
            raise ValueError("score interval must have positive width")
        return self


class DrawSlice(ScoreInterval):
    """One exact interval in the prepared grid, including a slice with no draws."""

    bucket: PairBucket


class ContentSimilarityDrawSampling(Contract, DrawAttempt):
    """Prepared score-only floor and realized grid, authenticated by the Council receipt."""

    __schema_stem__: ClassVar[str] = "story-similarity-draw-sampling"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-11-29",
            change="Declare the draw's score references, geometry and optional feedback source.",
            why="Saved sampling can be read separately from the Judge's fitted thresholds.",
        ),
    )

    merge_floor: ScoreCutoff = Field(
        description="Score-only floor from prepared Assembly settings."
    )
    lower_threshold: ScoreCutoff = Field(description="Unrounded lower sampling threshold.")
    lower_anchor: ScoreCutoff = Field(description="Grid point used to cut the lower thin band.")
    half_width: ScoreHalfWidth = Field(description="Configured thin-band half-width.")
    pair_budget: DiagnosticCount = Field(gt=0)
    slices: tuple[DrawSlice, ...] = Field(min_length=1)
    feedback_source: DrawAttempt | None = Field(
        default=None, description="Exact prior digest attempt whose feedback changed allocation."
    )

    @model_validator(mode="after")
    def _grid_is_a_partition(self) -> Self:
        if self.version != self.schema_version():
            raise ValueError("unsupported draw_sampling version")
        order = {bucket: index for index, bucket in enumerate(PairBucket)}
        if (
            len(self.slices) > self.pair_budget + len(PairBucket)
            or self.slices[0].low != -1
            or self.slices[-1].high != 1
            or any(
                left.high != right.low or order[left.bucket] > order[right.bucket]
                for left, right in pairwise(self.slices)
            )
        ):
            raise ValueError(
                "draw_sampling must partition the signed range in bucket order within budget"
            )
        lower = tuple(section for section in self.slices if section.bucket is PairBucket.LOWER_THIN)
        upper = tuple(section for section in self.slices if section.bucket is PairBucket.UPPER_THIN)
        if (
            self.slices[0].bucket is not PairBucket.FULLY_DISSIMILAR
            or self.slices[-1].bucket is not PairBucket.FULLY_SIMILAR
            or not lower
            or not upper
            or not lower[0].low < self.lower_anchor <= self.lower_threshold < lower[-1].high
            or not upper[0].low < self.merge_floor < upper[-1].high
        ):
            raise ValueError(
                "draw_sampling must keep both tails and straddle its recorded references"
            )
        if self.feedback_source is not None and self.feedback_source.date >= self.date:
            raise ValueError("draw_sampling feedback_source must name a prior UTC digest")
        return self


class MergeFloorSupport(Model):
    """Comparable usable evidence near the draw's recorded merge floor."""

    width: ScoreHalfWidth
    first_date: DiagnosticDate | None = Field(description="First contributing UTC digest, or null.")
    nights_used: DiagnosticCount
    usable_below: DiagnosticCount
    usable_at_or_above: DiagnosticCount

    @model_validator(mode="after")
    def _counts_name_their_coverage(self) -> Self:
        usable = self.usable_below + self.usable_at_or_above
        if (self.first_date is None) != (self.nights_used == 0) or (
            (usable == 0) != (self.nights_used == 0) or usable < self.nights_used
        ):
            raise ValueError("merge_floor_support must name exactly its contributing nights")
        return self
