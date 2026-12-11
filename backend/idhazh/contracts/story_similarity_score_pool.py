"""What score histogram and stratum denominators can preparation hand to settlement?"""

from typing import ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import ChangelogEntry, Contract, Model, RunId
from idhazh.contracts.story_similarity_diagnostics import (
    DiagnosticCount,
    DiagnosticDate,
    DiagnosticShare,
    ScorePoolHistogram,
)
from idhazh.contracts.story_similarity_pair_verdict import (
    RECOMPUTED_TOLERANCE,
    DecisionStratum,
)


class DrawStratumSummary(Model):
    """Population and sampled counts for one cluster-decision stratum."""

    stratum: DecisionStratum
    eligible_count: DiagnosticCount
    sampled_count: DiagnosticCount
    sampling_probability: DiagnosticShare

    @model_validator(mode="after")
    def _counts_nest(self) -> Self:
        if self.sampled_count > self.eligible_count:
            raise ValueError("stratum sampled_count cannot exceed eligible_count")
        expected = 0.0 if self.eligible_count == 0 else self.sampled_count / self.eligible_count
        if abs(self.sampling_probability - expected) > RECOMPUTED_TOLERANCE:
            raise ValueError("stratum sampling_probability must match sampled over eligible")
        return self


class DrawSliceStratum(Model):
    """Cell-level population and draw count for one (slice_index, decision_stratum) cell."""

    slice_index: DiagnosticCount
    stratum: DecisionStratum
    eligible_count: DiagnosticCount = Field(gt=0)
    sampled_count: DiagnosticCount

    @model_validator(mode="after")
    def _sampled_fits_cell(self) -> Self:
        if self.sampled_count > self.eligible_count:
            raise ValueError("slice_strata sampled_count cannot exceed eligible_count")
        return self


class ContentSimilarityScorePool(Contract):
    """One histogram, optional stratum cells, and invocation carried in preparation."""

    __schema_stem__: ClassVar[str] = "story-similarity-score-pool"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-11",
            change="Add nullable decision-stratum and slice-stratum sampling summaries.",
            why=(
                "Settlement reconstructs unbiased cell-weighted false-merge and "
                "missed-merge rates."
            ),
        ),
        ChangelogEntry(
            version="2026-11-21",
            change="Declare the score pool histogram and the invocation it belongs to.",
            why="Settlement can read the pool without rescoring or confusing attempts.",
        ),
    )

    date: DiagnosticDate = Field(description="The UTC digest date of the scored pairs.")
    run_id: RunId
    attempt: int = Field(strict=True, ge=1)
    histogram: ScorePoolHistogram
    decision_strata: tuple[DrawStratumSummary, ...] | None = None
    slice_strata: tuple[DrawSliceStratum, ...] | None = None
