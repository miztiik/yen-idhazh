"""What a summary is scored against."""

from __future__ import annotations

from typing import Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model, Slug


class EvaluationConfig(Model):
    chunk_words: int = Field(
        default=900,
        ge=1,
        description=(
            "Words of article the faithfulness scorer reads in one window. Attention is "
            "quadratic in the premise, so a whole long article in one pass is the "
            "expensive shape. The default has never been calibrated (Guardrail #10): with no "
            "human labels there is nothing to tune it against, and a sweep would show "
            "only that the number moves. Moving it moves `scorer_version`, which restarts "
            "the run-day count in `evaluation.label_min_run_days`."
        ),
    )
    chunk_overlap_words: int = Field(
        default=150,
        ge=0,
        description=(
            "Words shared between one window and the next, so a claim that straddles a "
            "boundary is still whole somewhere. Must sit below `chunk_words`."
        ),
    )
    max_window_response_bytes: int = Field(
        default=1024,
        gt=0,
        strict=True,
        description="Maximum reply bytes for one native digest faithfulness window.",
    )
    band_high_min: float = Field(default=0.80, ge=0.0, le=1.0)
    band_medium_min: float = Field(default=0.50, ge=0.0, le=1.0)
    spot_checks_per_week: int = Field(default=10, ge=0)
    labellers: list[Slug] = Field(
        default_factory=list,
        description=(
            "Who may write a faithfulness label. Empty by default, so a fresh clone can "
            "draw the queue and read it but cannot record a verdict. The list is what "
            "keeps a machine out of the label ledger: there is no author field a model "
            "could fill, and adding one would be a schema change with a written reason. "
            "CLAUDE.md section 1a now permits a model judge, so this roster is a choice "
            "and no longer a ban."
        ),
    )
    label_draw_per_decile: int = Field(
        default=6,
        ge=1,
        description=(
            "Labels drawn from each hhem decile. Uniform, not weighted to the cuts: the "
            "first question is what `high` means at all, and a boundary-weighted draw "
            "cannot answer that."
        ),
    )
    label_min_run_days: int = Field(
        default=10,
        ge=1,
        description=(
            "Distinct run-days at one scorer version before a draw is worth finalising. "
            "A draw over one day is a draw over one day's sources. It is the only "
            "collection requirement: a draw is one pool at one scorer, and the figure "
            "read off it is reported rather than withheld."
        ),
    )

    @model_validator(mode="after")
    def _bands_and_ranges_are_ordered(self) -> Self:
        if self.band_medium_min >= self.band_high_min:
            raise ValueError("band_medium_min must sit below band_high_min")
        # The chunker steps `chunk_words - chunk_overlap_words`. An overlap at or
        # above the window makes that step zero or negative, and the clamp that
        # stops it looping walks a long article one word at a time - a job that
        # never finishes rather than a job that fails.
        if self.chunk_overlap_words >= self.chunk_words:
            raise ValueError("chunk_overlap_words must sit below chunk_words")
        return self
